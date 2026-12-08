import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { ActivityEntry } from './contract';

/**
 * Address poisoning: an attacker sends dust, or a transfer of nothing, from
 * an address made to look like one the user pays, hoping the user copies
 * it from their history. So an incoming transfer below these amounts, from
 * an address that isn't in the user's signed address book, is hidden until
 * the user asks to see it.
 *
 * Compiled in, in base units, so no server can move them. Each is about
 * ₹10 (8 Dec 2026: 1 USDC is about ₹92.50, 1 SOL about ₹12,000): below
 * what a person sends on purpose, and far above what poisoning costs to
 * send (often a few thousand lamports, or 0.000001 USDC). A hidden
 * transfer is one tap away, never deleted.
 */
export const DUST_THRESHOLDS: Readonly<Record<TokenSymbol, bigint>> = Object.freeze({
  /** 0.001 SOL. */
  SOL: 1_000_000n,
  /** 0.10 USDC. */
  USDC: 100_000n,
  /** 0.10 USDT. */
  USDT: 100_000n,
});

/** Whether an amount of a token is below its threshold. Zero always is. */
export function isDustAmount(token: TokenSymbol, amount: bigint): boolean {
  return amount < DUST_THRESHOLDS[token];
}

/**
 * Whether an entry is incoming dust: a receive whose every incoming leg is
 * below its token's threshold (a transfer of nothing included). Whether to
 * hide it also depends on who sent it (activity-view.ts).
 */
export function isSmallIncoming(entry: ActivityEntry): boolean {
  if (entry.kind !== 'receive') return false;
  const incoming = entry.legs.filter((leg) => leg.direction === 'in');
  return incoming.every((leg) => isDustAmount(leg.token, BigInt(leg.amount)));
}
