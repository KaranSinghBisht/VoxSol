import { isSignature } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import type { Locale } from 'next-intl';
import { formatTokenAmount } from '@/features/portfolio/display';
import { toDecimalString } from '@/features/portfolio/holdings';
import type { ActivityEntry, ActivityLeg, EntryKind } from './contract';

/** A public explorer: anyone can check a transaction there without VoxSol. */
export const EXPLORER_TX_URL = 'https://explorer.solana.com/tx/';

/** The explorer's page for a transaction, or null for anything that isn't a signature. */
export function explorerUrl(signature: string): string | null {
  return isSignature(signature) ? `${EXPLORER_TX_URL}${signature}` : null;
}

/** A leg's exact amount, to the token's last decimal, with the UI's grouping. */
export function exactAmount(leg: ActivityLeg, locale: Locale): string {
  const decimal = toDecimalString(BigInt(leg.amount), TOKENS[leg.token].decimals);
  return formatTokenAmount(decimal, leg.token, locale);
}

/** The network fee in SOL, exactly, or null when the user paid none. */
export function feeInSol(entry: ActivityEntry, locale: Locale): string | null {
  if (entry.feeLamports === null || entry.feeLamports === '0') return null;
  const decimal = toDecimalString(BigInt(entry.feeLamports), TOKENS.SOL.decimals);
  return formatTokenAmount(decimal, 'SOL', locale);
}

/**
 * The value stored with a leg, in the currency it was stored in, or null.
 * Never a value worked out now: a receive read from the chain has none.
 */
export function storedValue(
  leg: ActivityLeg,
  currency: string | null,
  locale: Locale,
): string | null {
  if (leg.valueThen === null || currency === null) return null;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
      leg.valueThen as `${number}`,
    );
  } catch {
    // A currency code Intl doesn't know: show no value rather than a wrong one.
    return null;
  }
}

/** When it happened, in this browser's own time zone (as the portfolio's "Updated" time). */
export function whenText(at: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(at),
  );
}

/** What VoxSol posts, when it failed: the title says so, for someone who reads only that. */
const NOT_DONE = { send: 'not_sent', swap: 'not_swapped', between_wallets: 'not_moved' } as const;

/**
 * An entry's title, as a key under Activity.kind. A move between the user's
 * wallet and their AI allowance says which way the money went, read from its
 * own amounts; one that moved nothing, or went both ways, doesn't guess.
 */
export type TitleKey =
  EntryKind | 'to_allowance' | 'from_allowance' | (typeof NOT_DONE)[keyof typeof NOT_DONE];

export function titleKey(entry: ActivityEntry): TitleKey {
  if (entry.status === 'failed' && entry.kind in NOT_DONE) {
    return NOT_DONE[entry.kind as keyof typeof NOT_DONE];
  }
  if (entry.kind !== 'between_wallets') return entry.kind;
  const ways = new Set(entry.legs.map((leg) => leg.direction));
  if (ways.size !== 1) return 'between_wallets';
  return ways.has('out') ? 'to_allowance' : 'from_allowance';
}

/**
 * The status sentence's key under Activity.status. The failure sentences
 * are the send flow's own (a test holds them equal).
 */
export type StatusKey =
  `final.${EntryKind}` | 'submitted' | 'failedLanded' | 'failedNeverLanded' | 'failedUnknown';

export function statusKey(entry: ActivityEntry): StatusKey {
  if (entry.status === 'submitted') return 'submitted';
  if (entry.status === 'failed') {
    if (entry.failure === null) return 'failedUnknown';
    return entry.failure === 'landed' ? 'failedLanded' : 'failedNeverLanded';
  }
  return `final.${entry.kind}`;
}
