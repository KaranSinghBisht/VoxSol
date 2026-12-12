import { address, type Address } from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';

/** One owner's change in one mint, in base units. Negative when the balance fell. */
export interface TokenMove {
  readonly owner: Address;
  readonly mint: Address;
  readonly delta: bigint;
}

/** One account's lamport change. Negative when the balance fell. */
export interface SolMove {
  readonly account: Address;
  readonly delta: bigint;
}

/**
 * A finalized transaction, reduced to what a claimed ask can be checked against.
 * `root` is role 0 of the Swig config the signature signed for. `swigWallet`
 * is set only when that config derives the wallet the instruction names.
 */
export interface Landed {
  readonly succeeded: boolean;
  readonly root: Address | null;
  readonly swigWallet: Address | null;
  readonly tokens: readonly TokenMove[];
  readonly sol: readonly SolMove[];
  /** Unix time of the block. Null when the node gave none, which is not proof. */
  readonly blockTime: number | null;
}

/** The ask the signature was claimed for, in the shape the chain check needs. */
export interface ProvenAsk {
  readonly kind: 'send' | 'swap';
  readonly amount: string;
  readonly unit: string;
  readonly token: TokenSymbol | null;
  readonly from: TokenSymbol | null;
  readonly to: TokenSymbol | null;
  readonly contact: Address | null;
  readonly wallet: Address;
  /** Exact base units stored with the claim. */
  readonly baseUnits: bigint;
  /** Unix seconds of allowance_claimed_at. The block may be two minutes earlier. */
  readonly claimedAt: number;
}

export type LandedCode =
  'failed' | 'not_swig' | 'wrong_root' | 'send_miss' | 'swap_miss' | 'too_old';

/** A block this many seconds before the claim can still be the one just sent. */
const CLAIM_CLOCK_SKEW_SECONDS = 120;

function tooOld(ask: ProvenAsk, landed: Landed): boolean {
  if (landed.blockTime === null) return true;
  return landed.blockTime < ask.claimedAt - CLAIM_CLOCK_SKEW_SECONDS;
}

function tokenDelta(landed: Landed, owner: Address, mint: Address): bigint {
  return landed.tokens
    .filter((row) => row.owner === owner && row.mint === mint)
    .reduce((sum, row) => sum + row.delta, 0n);
}

function solDelta(landed: Landed, account: Address): bigint {
  return landed.sol
    .filter((row) => row.account === account)
    .reduce((sum, row) => sum + row.delta, 0n);
}

/** SOL is native lamports plus wrapped SOL. Any other token is its mint alone. */
function holding(landed: Landed, account: Address, symbol: TokenSymbol): bigint {
  const mint = address(TOKENS[symbol].mint);
  const tokens = tokenDelta(landed, account, mint);
  return symbol === 'SOL' ? solDelta(landed, account) + tokens : tokens;
}

function sendMiss(ask: ProvenAsk, landed: Landed): LandedCode | null {
  if (ask.token === null || ask.contact === null || ask.baseUnits <= 0n) return 'send_miss';
  if (landed.swigWallet === null) return 'send_miss';
  const contact = holding(landed, ask.contact, ask.token);
  const wallet = holding(landed, landed.swigWallet, ask.token);
  return contact === ask.baseUnits && wallet === -ask.baseUnits ? null : 'send_miss';
}

function swapMiss(ask: ProvenAsk, landed: Landed): LandedCode | null {
  if (ask.from === null || ask.to === null || ask.baseUnits <= 0n) return 'swap_miss';
  if (landed.swigWallet === null) return 'swap_miss';
  const from = holding(landed, landed.swigWallet, ask.from);
  const to = holding(landed, landed.swigWallet, ask.to);
  return from === -ask.baseUnits && to > 0n ? null : 'swap_miss';
}

/**
 * Null when the finalized transaction moved the stored base units. SOL
 * counts native lamports and wrapped SOL together. A rupee or dollar ask
 * uses the units stored at the claim, so the unit on the row is not a refusal.
 * The block must be no earlier than the claim, allowing two minutes of skew.
 * A missing block time is not proof, so an older payment of the same amount
 * cannot be marked as this ask.
 */
export function landedRefusal(ask: ProvenAsk, landed: Landed): LandedCode | null {
  if (!landed.succeeded) return 'failed';
  if (landed.swigWallet === null || landed.root === null) return 'not_swig';
  if (landed.root !== ask.wallet) return 'wrong_root';
  if (tooOld(ask, landed)) return 'too_old';
  return ask.kind === 'send' ? sendMiss(ask, landed) : swapMiss(ask, landed);
}
