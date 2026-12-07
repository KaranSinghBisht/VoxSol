// The one instruction inside SignV2, against what the user approved. Swig
// already bounds how much of each token can leave; these checks bind what
// Swig cannot: the exact amount and recipient of a payment, and for a swap
// that its output comes back to the allowance's own token account (Swig
// does not look at where a swap's output goes).
//
// Routes are read with @voxsol/solana's own reader (identifyInstruction,
// parseRouteArgs, ROUTE_ACCOUNTS, guaranteedOutput), the one the main
// wallet's swaps use, which also parses the route plan to its end. The fee
// rule here is stricter than the main wallet's: no platform fee at all.

import type { Address } from '@solana/kit';
import { identifyInstruction } from '@voxsol/solana/check';
import type { DecodedInstruction } from '@voxsol/solana/decode';
import {
  guaranteedOutput,
  JUPITER_EVENT_AUTHORITY,
  parseRouteArgs,
  ROUTE_ACCOUNTS,
  type RouteKind,
} from '@voxsol/solana/swap';

import { readU64 } from '../bytes';
import { JUPITER_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from '../presets';
import { findAllowanceTokenAccount, findAssociatedTokenAccount } from '../program';
import { passes, refuse, type AllowanceChecked } from './refusals';

export interface ExpectedPay {
  readonly kind: 'pay';
  readonly mint: Address;
  readonly decimals: number;
  /** The contact's wallet, from the signed contact book. Its token account is derived. */
  readonly contact: Address;
  readonly amount: bigint;
}

export interface ExpectedTrade {
  readonly kind: 'trade';
  readonly inputMint: Address;
  readonly outputMint: Address;
  /** The most of the input the route may take. */
  readonly maxInAmount: bigint;
  /** The least the route must guarantee to deliver: what the user heard. */
  readonly minOutAmount: bigint;
}

/** TransferChecked: u8 12, u64 amount, u8 decimals; source, mint, destination, authority. */
const TRANSFER_CHECKED = 12;
const TRANSFER_CHECKED_LENGTH = 10;

export async function checkPayInner(
  ix: DecodedInstruction,
  expected: ExpectedPay,
  wallet: Address,
): Promise<AllowanceChecked<null>> {
  const [source, mint, destination, authority] = ix.accounts.map((a) => a.address);
  const shape =
    ix.data.length === TRANSFER_CHECKED_LENGTH &&
    ix.data[0] === TRANSFER_CHECKED &&
    ix.accounts.length === 4;
  if (ix.programAddress !== TOKEN_PROGRAM_ADDRESS || !shape) {
    return refuse('not_transfer_checked');
  }
  if (mint !== expected.mint) {
    return refuse('wrong_token');
  }
  if (source !== (await findAllowanceTokenAccount(wallet, expected.mint))) {
    return refuse('wrong_source');
  }
  if (destination !== (await findAssociatedTokenAccount(expected.contact, expected.mint))) {
    return refuse('wrong_recipient');
  }
  if (authority !== wallet) {
    return refuse('wrong_owner');
  }
  if (ix.data[9] !== expected.decimals) {
    return refuse('wrong_decimals');
  }
  return readU64(ix.data, 1) === expected.amount ? passes(null) : refuse('wrong_amount');
}

interface OwnAccounts {
  readonly wallet: Address;
  readonly input: Address;
  readonly output: Address;
}

/** The route's named accounts: the allowance spends, from and to its own accounts, in the approved tokens. */
function checkRouteAccounts(
  at: (index: number) => Address | undefined,
  kind: RouteKind,
  expected: ExpectedTrade,
  own: OwnAccounts,
): AllowanceChecked<null> {
  const p = ROUTE_ACCOUNTS[kind];
  if (at(p.authority) !== own.wallet) return refuse('wrong_route_authority');
  if (at(p.sourceMint) !== expected.inputMint) return refuse('wrong_token');
  if (at(p.destinationMint) !== expected.outputMint) return refuse('wrong_output_token');
  if (at(p.source) !== own.input) return refuse('wrong_source');
  const optional =
    p.optionalDestination === null ? JUPITER_PROGRAM_ADDRESS : at(p.optionalDestination);
  const elsewhere = optional !== JUPITER_PROGRAM_ADDRESS && optional !== own.output;
  if (at(p.destination) !== own.output || elsewhere) return refuse('wrong_recipient');
  const fixed =
    at(p.sourceTokenProgram) === TOKEN_PROGRAM_ADDRESS &&
    at(p.destinationTokenProgram) === TOKEN_PROGRAM_ADDRESS &&
    at(p.eventAuthority) === JUPITER_EVENT_AUTHORITY &&
    at(p.program) === JUPITER_PROGRAM_ADDRESS;
  return fixed ? passes(null) : refuse('route_accounts');
}

function routeKind(ix: DecodedInstruction): RouteKind | null {
  const kind = identifyInstruction(ix.programAddress, ix.data, ix.accounts);
  return kind === 'jupiter.route_v2' || kind === 'jupiter.shared_accounts_route_v2' ? kind : null;
}

export async function checkTradeInner(
  ix: DecodedInstruction,
  expected: ExpectedTrade,
  wallet: Address,
): Promise<AllowanceChecked<null>> {
  const kind = routeKind(ix);
  const args = kind === null ? null : parseRouteArgs(kind, ix.data);
  if (kind === null || args === null) {
    return refuse('not_a_route');
  }
  const own: OwnAccounts = {
    wallet,
    input: await findAllowanceTokenAccount(wallet, expected.inputMint),
    output: await findAllowanceTokenAccount(wallet, expected.outputMint),
  };
  const bound = checkRouteAccounts((i) => ix.accounts[i]?.address, kind, expected, own);
  if (!bound.ok) return bound;
  if (args.inAmount > expected.maxInAmount) return refuse('input_too_high');
  if (args.platformFeeBps !== 0 || args.positiveSlippageBps !== 0) return refuse('route_fee');
  return guaranteedOutput(args) >= expected.minOutAmount ? passes(null) : refuse('output_too_low');
}
