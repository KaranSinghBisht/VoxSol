import type { Address } from '@solana/kit';
import type { IdentifiedInstruction } from '../check/allowlist';
import { associatedTokenAddress, mintOf } from '../derive';
import {
  JUPITER_AGGREGATOR_V6,
  JUPITER_ORDER_ENGINE,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from '../programs';
import { passes, refuse, type Checked } from '../refusal';
import type { SwapApproval } from '../verify/approval';
import {
  FILL_ACCOUNTS,
  JUPITER_EVENT_AUTHORITY,
  ROUTE_ACCOUNTS,
  guaranteedOutput,
  parseFillArgs,
  parseRouteArgs,
  type RouteKind,
} from './jupiter-route';

/** The user's token accounts a swap must use, derived here from the approval. */
export interface SwapAccounts {
  /** The wallet's associated token account for the input (wrapped SOL for SOL). */
  readonly input: Address;
  /** The wallet's associated token account for the output (wrapped SOL for SOL). */
  readonly output: Address;
  /** The wallet's wrapped SOL account. */
  readonly wrappedSol: Address;
}

export async function swapAccountsOf(approval: SwapApproval): Promise<SwapAccounts> {
  const [input, output, wrappedSol] = await Promise.all([
    associatedTokenAddress(approval.wallet, mintOf(approval.input.token)),
    associatedTokenAddress(approval.wallet, mintOf(approval.output.token)),
    associatedTokenAddress(approval.wallet, mintOf('SOL')),
  ]);
  return { input, output, wrappedSol };
}

const SWAP_KINDS: readonly IdentifiedInstruction['kind'][] = [
  'jupiter.route_v2',
  'jupiter.shared_accounts_route_v2',
  'order_engine.fill',
];

function isRouteKind(kind: IdentifiedInstruction['kind']): kind is RouteKind {
  return kind === 'jupiter.route_v2' || kind === 'jupiter.shared_accounts_route_v2';
}

function at(instruction: IdentifiedInstruction, index: number): Address | undefined {
  return instruction.accounts[index]?.address;
}

/** The accounts a route names: the wallet's authority and accounts, the approved mints. */
function checkRouteAccounts(
  instruction: IdentifiedInstruction,
  kind: RouteKind,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<null> {
  const position = ROUTE_ACCOUNTS[kind];
  const account = (index: number) => at(instruction, index);
  if (account(position.authority) !== approval.wallet) return refuse('unexpected_movement');
  if (account(position.source) !== accounts.input) return refuse('unexpected_movement');
  if (account(position.destination) !== accounts.output) return refuse('wrong_recipient');
  // route_v2's optional destination: the program's own address means none.
  const optional = position.optionalDestination;
  const other = optional === null ? JUPITER_AGGREGATOR_V6 : account(optional);
  if (other !== JUPITER_AGGREGATOR_V6 && other !== accounts.output)
    return refuse('wrong_recipient');
  const mints = [account(position.sourceMint), account(position.destinationMint)];
  const programs = [
    account(position.sourceTokenProgram),
    account(position.destinationTokenProgram),
  ];
  if (mints[0] !== mintOf(approval.input.token) || mints[1] !== mintOf(approval.output.token)) {
    return refuse('wrong_token');
  }
  if (!programs.every((program) => program === TOKEN_PROGRAM)) return refuse('wrong_token');
  const fixed = account(position.eventAuthority) === JUPITER_EVENT_AUTHORITY;
  return fixed && account(position.program) === JUPITER_AGGREGATOR_V6
    ? passes(null)
    : refuse('instruction_not_allowed');
}

/**
 * A route's arguments against the approval: it takes at most the approved
 * input, charges no more than the routing fee the user was shown and no
 * positive-slippage fee, and its on-chain floor is at least the approved
 * minimum. The floor is what protects the user at landing; the simulation
 * only shows one possible outcome.
 */
function checkRouteArgs(
  instruction: IdentifiedInstruction,
  kind: RouteKind,
  approval: SwapApproval,
): Checked<null> {
  const args = parseRouteArgs(kind, instruction.data);
  if (args === null) return refuse('instruction_not_allowed');
  if (args.inAmount > approval.input.maxAmount) return refuse('input_too_high');
  if (args.platformFeeBps > approval.maxRoutingFeeBps || args.positiveSlippageBps !== 0) {
    return refuse('fee_too_high');
  }
  return guaranteedOutput(args) >= approval.output.minAmount
    ? passes(null)
    : refuse('output_too_low');
}

/** A side of a fill names the wallet's own account, or none when native SOL moves instead. */
function isOwnSide(address: Address | undefined, own: Address, isSol: boolean): boolean {
  return address === own || (isSol && address === JUPITER_ORDER_ENGINE);
}

/**
 * A JupiterZ fill moves exactly input_amount from the taker and exactly
 * output_amount to the taker, or fails. The taker is the wallet, both sides
 * use the wallet's own accounts, and the amounts are within the approval.
 * Returns the maker, the one counterparty a fill brings.
 */
function checkFill(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<Address> {
  const account = (index: number) => at(instruction, index);
  const inputIsSol = approval.input.token === 'SOL';
  const outputIsSol = approval.output.token === 'SOL';
  if (account(FILL_ACCOUNTS.taker) !== approval.wallet) return refuse('unexpected_movement');
  if (!isOwnSide(account(FILL_ACCOUNTS.takerInput), accounts.input, inputIsSol)) {
    return refuse('unexpected_movement');
  }
  if (!isOwnSide(account(FILL_ACCOUNTS.takerOutput), accounts.output, outputIsSol)) {
    return refuse('wrong_recipient');
  }
  const mintsMatch =
    account(FILL_ACCOUNTS.inputMint) === mintOf(approval.input.token) &&
    account(FILL_ACCOUNTS.outputMint) === mintOf(approval.output.token);
  const programs = [FILL_ACCOUNTS.inputTokenProgram, FILL_ACCOUNTS.outputTokenProgram];
  if (!mintsMatch || !programs.every((index) => account(index) === TOKEN_PROGRAM)) {
    return refuse('wrong_token');
  }
  if (account(FILL_ACCOUNTS.systemProgram) !== SYSTEM_PROGRAM)
    return refuse('instruction_not_allowed');
  const { inputAmount, outputAmount } = parseFillArgs(instruction.data);
  if (inputAmount > approval.input.maxAmount) return refuse('input_too_high');
  if (outputAmount < approval.output.minAmount) return refuse('output_too_low');
  const maker = account(FILL_ACCOUNTS.maker);
  return maker === undefined ? refuse('instruction_not_allowed') : passes(maker);
}

/**
 * Binds a swap's one route or fill to the approval, before simulating. No
 * swap instruction guarantees nothing (`output_too_low`); two would move the
 * input twice (`unexpected_movement`). Returns the market makers the
 * transaction itself names (a fill's maker), for the signer check.
 */
export function verifySwapRoute(
  instructions: readonly IdentifiedInstruction[],
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<readonly Address[]> {
  const swaps = instructions.filter((each) => SWAP_KINDS.includes(each.kind));
  const [swap, ...more] = swaps;
  if (swap === undefined) return refuse('output_too_low');
  if (more.length > 0) return refuse('unexpected_movement');
  if (swap.kind === 'order_engine.fill') {
    const maker = checkFill(swap, approval, accounts);
    return maker.ok ? passes([maker.value]) : maker;
  }
  const kind = swap.kind;
  if (!isRouteKind(kind)) return refuse('instruction_not_allowed');
  const bound = checkRouteAccounts(swap, kind, approval, accounts);
  if (!bound.ok) return bound;
  const args = checkRouteArgs(swap, kind, approval);
  return args.ok ? passes([]) : args;
}
