import { getBase64Encoder, isAddress } from '@solana/kit';
import { z } from 'zod';
import { identifyInstruction } from '../check/shapes';
import { guaranteedOutput, parseRouteArgs, type RouteArgs } from '../swap/jupiter-route';
import { JupiterError } from './errors';
import {
  MAX_SLIPPAGE_BPS,
  checkQuotedSwap,
  checkSwapRequest,
  queryString,
  type CheckedSwap,
  type SwapRequest,
} from './pair';
import { Address, Rate, U64String, base64Up, deepFreeze, venueLabels } from './primitives';

/**
 * GET /swap/v2/build: Metis routing only, raw instructions, no Jupiter swap
 * fee; the caller assembles, signs and sends the transaction itself (it
 * can't go to /execute). For the AI allowance, where the swap instruction
 * runs inside a Swig role. Documented on 7 Dec 2026 at
 * https://developers.jup.ag/docs/api-reference/swap/build.md
 *
 * VoxSol never sends `platformFeeBps`, `feeAccount`, `tipAmount` or `payer`:
 * no fee, no tip, and the taker pays its own fees (PLAN.md section 4).
 */
export const BUILD_ENGINE_LABEL = 'Metis';

export interface BuildRequest extends SwapRequest {
  /** Fixed slippage in whole bps up to `MAX_SLIPPAGE_BPS`, or "rtse" for Jupiter's estimate. Jupiter's default is 50. */
  readonly slippageBps?: number | 'rtse';
  /** At most this many accounts in the route, 1 to 64, to leave room for a wrapper. */
  readonly maxAccounts?: number;
  /** False keeps wrapped SOL as wrapped SOL. Jupiter's default is true. */
  readonly wrapAndUnwrapSol?: boolean;
  /** Exchanges the route may not use, by Jupiter's names for them. */
  readonly excludeDexes?: readonly string[];
}

/** What Jupiter calls an exchange, such as "Meteora DLMM" or "SolFi V2". */
const DEX_LABEL = /^[A-Za-z0-9][A-Za-z0-9 .]{0,39}$/;

/** The query for /build: the pair, amount and taker, and only the options VoxSol allows. */
export function buildQuery(request: BuildRequest): string {
  checkSwapRequest(request);
  const params: Record<string, string> = {
    inputMint: request.inputMint,
    outputMint: request.outputMint,
    amount: request.amount.toString(),
    taker: request.taker,
  };
  const { slippageBps, maxAccounts, wrapAndUnwrapSol, excludeDexes } = request;
  if (slippageBps !== undefined) {
    if (slippageBps !== 'rtse' && !allowedSlippage(slippageBps)) {
      throw new JupiterError('invalid_request', { detail: 'slippage outside 0 to 300 bps' });
    }
    params.slippageBps = String(slippageBps);
  }
  if (maxAccounts !== undefined) {
    if (!Number.isInteger(maxAccounts) || maxAccounts < 1 || maxAccounts > 64) {
      throw new JupiterError('invalid_request', { detail: 'max accounts outside 1 to 64' });
    }
    params.maxAccounts = String(maxAccounts);
  }
  if (wrapAndUnwrapSol !== undefined) params.wrapAndUnwrapSol = String(wrapAndUnwrapSol);
  if (excludeDexes !== undefined && excludeDexes.length > 0) {
    if (!excludeDexes.every((label) => DEX_LABEL.test(label))) {
      throw new JupiterError('invalid_request', { detail: 'not an exchange’s name' });
    }
    params.excludeDexes = excludeDexes.join(',');
  }
  return queryString(params);
}

/** Whole basis points from 0 up to the cap every quote is held to. */
function allowedSlippage(bps: number): boolean {
  return Number.isInteger(bps) && bps >= 0 && BigInt(bps) <= MAX_SLIPPAGE_BPS;
}

const Instruction = z.object({
  programId: Address,
  accounts: z
    .array(z.object({ pubkey: Address, isWritable: z.boolean(), isSigner: z.boolean() }))
    .max(256),
  data: base64Up(1232),
});

const Instructions = z.array(Instruction).max(64);

export const BuildResponse = z.object({
  inputMint: z.string(),
  outputMint: z.string(),
  inAmount: U64String,
  outAmount: U64String,
  otherAmountThreshold: U64String,
  swapMode: z.string().optional(),
  slippageBps: Rate.optional(),
  routePlan: z
    .array(z.object({ swapInfo: z.object({ label: z.string() }) }))
    .max(64)
    .optional(),
  computeBudgetInstructions: Instructions,
  setupInstructions: Instructions,
  swapInstruction: Instruction,
  cleanupInstruction: Instruction.nullish(),
  otherInstructions: Instructions.optional(),
  /** Only present when `tipAmount` was sent, which VoxSol never does. */
  tipInstruction: Instruction.nullish(),
  addressesByLookupTableAddress: z.record(Address, z.array(Address).max(256)).nullish(),
  transactionVersion: z.union([z.literal(0), z.literal(1)]).optional(),
  blockhashWithMetadata: z.object({
    blockhash: z.array(z.number().int().min(0).max(255)).length(32),
    lastValidBlockHeight: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }),
});

export type BuildResponse = z.infer<typeof BuildResponse>;

/** An instruction as Jupiter returned it, with its data decoded. */
export interface BuildInstruction {
  readonly programAddress: string;
  readonly accounts: readonly {
    readonly address: string;
    readonly isSigner: boolean;
    readonly isWritable: boolean;
  }[];
  readonly data: Uint8Array;
}

export interface Build extends CheckedSwap {
  readonly engine: typeof BUILD_ENGINE_LABEL;
  readonly taker: string;
  readonly slippageBps: string | null;
  readonly venues: readonly string[];
  readonly instructions: {
    readonly computeBudget: readonly BuildInstruction[];
    readonly setup: readonly BuildInstruction[];
    readonly swap: BuildInstruction;
    readonly cleanup: BuildInstruction | null;
    readonly other: readonly BuildInstruction[];
  };
  /** Lookup table address to the addresses it holds, for compiling a v0 message. */
  readonly addressLookupTables: Readonly<Record<string, readonly string[]>>;
  readonly blockhash: { readonly bytes: Uint8Array; readonly lastValidBlockHeight: bigint };
  readonly receivedAtMs: number;
}

/** What the swap instruction tells Jupiter's program, or null when it isn't one of the routes VoxSol reads. */
function routeArgsOf({ programAddress, accounts, data }: BuildInstruction): RouteArgs | null {
  if (!isAddress(programAddress)) return null;
  const refs = [];
  for (const { address, isSigner, isWritable } of accounts) {
    if (!isAddress(address)) return null;
    refs.push({ address, signer: isSigner, writable: isWritable });
  }
  const kind = identifyInstruction(programAddress, data, refs);
  if (kind !== 'jupiter.route_v2' && kind !== 'jupiter.shared_accounts_route_v2') return null;
  return parseRouteArgs(kind, data);
}

/**
 * The least the route is sure to deliver, read from the route itself, since
 * that is what Jupiter's program holds it to and what the browser checks.
 * Jupiter states the same floor rounded up: a base unit higher, which
 * promised to the user had every trade refused (found 11 Dec 2026).
 */
function sureOutput(swap: BuildInstruction, stated: bigint): bigint {
  const args = routeArgsOf(swap);
  if (args === null) throw new JupiterError('response_mismatch', { detail: 'not a known route' });
  const sure = guaranteedOutput(args);
  if (sure + 1n < stated) {
    throw new JupiterError('response_mismatch', { detail: 'the route guarantees too little' });
  }
  return sure < stated ? sure : stated;
}

/**
 * Checks a parsed /build answer against the request: the same beta mints
 * and exact input, a v0 build, a route that guarantees what was quoted, and
 * no tip instruction (a tip is a SOL transfer the user never approved).
 */
export function summarizeBuild(
  response: BuildResponse,
  request: BuildRequest,
  receivedAtMs: number,
): Build {
  const swap = checkQuotedSwap(response, request);
  if (response.tipInstruction !== undefined && response.tipInstruction !== null) {
    throw new JupiterError('tip_present', { detail: 'a tip instruction was added' });
  }
  if (response.transactionVersion !== undefined && response.transactionVersion !== 0) {
    throw new JupiterError('response_mismatch', { detail: 'not version 0' });
  }
  const { blockhash, lastValidBlockHeight } = response.blockhashWithMetadata;
  const route = toInstruction(response.swapInstruction);
  return deepFreeze({
    ...swap,
    output: { ...swap.output, minimum: sureOutput(route, swap.output.minimum) },
    engine: BUILD_ENGINE_LABEL,
    taker: request.taker,
    slippageBps: response.slippageBps ?? null,
    venues: venueLabels((response.routePlan ?? []).map((step) => step.swapInfo.label)),
    instructions: {
      computeBudget: response.computeBudgetInstructions.map(toInstruction),
      setup: response.setupInstructions.map(toInstruction),
      swap: route,
      cleanup: response.cleanupInstruction ? toInstruction(response.cleanupInstruction) : null,
      other: (response.otherInstructions ?? []).map(toInstruction),
    },
    addressLookupTables: response.addressesByLookupTableAddress ?? {},
    blockhash: {
      bytes: Uint8Array.from(blockhash),
      lastValidBlockHeight: BigInt(lastValidBlockHeight),
    },
    receivedAtMs,
  });
}

function toInstruction(instruction: z.infer<typeof Instruction>): BuildInstruction {
  return {
    programAddress: instruction.programId,
    accounts: instruction.accounts.map((account) => ({
      address: account.pubkey,
      isSigner: account.isSigner,
      isWritable: account.isWritable,
    })),
    data: Uint8Array.from(getBase64Encoder().encode(instruction.data)),
  };
}
