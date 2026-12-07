import 'server-only';
import { isSolanaAddress } from '@voxsol/intents/address';
import type { LogValue } from '@/observability/server-log';
import type { ListLoad, SanctionsList } from './sanctions-list';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * A list last confirmed against OFAC more than 72 hours ago can't clear
 * anyone. The refresh runs daily, so this allows two missed runs (a
 * Treasury outage over a weekend, a failed cron) before sends stop. Shorter
 * is safer and stops sends sooner when the refresh breaks: an owner's and a
 * lawyer's call.
 */
export const MAX_LIST_AGE_MS = 72 * HOUR_MS;

/** A list stamped this far in the future means a broken clock or a bad write, not a fresh list. */
export const MAX_CLOCK_AHEAD_MS = 5 * MINUTE_MS;

/** Why screening can't give an answer. Every one of them refuses a send. */
export type CannotSayReason =
  'no_list' | 'list_unavailable' | 'list_too_old' | 'list_clock_ahead' | 'not_an_address';

/** Which list an answer came from: its date and when it was fetched. Never an address. */
export interface ListStamp {
  readonly publishedOn: string;
  readonly fetchedAt: number;
}

/**
 * - clear: no address is on a list that is current
 * - listed: at least one address is on the list
 * - cannot_say: no current list, or an input that isn't an address
 */
export type ScreeningVerdict =
  | { readonly outcome: 'clear'; readonly list: ListStamp }
  | { readonly outcome: 'listed'; readonly list: ListStamp }
  | { readonly outcome: 'cannot_say'; readonly reason: CannotSayReason };

/**
 * Screens addresses against the list: the user's own wallet, or every
 * address a send credits (the recipient's wallet and the token account the
 * transfer pays into). OFAC lists exact addresses, and a 32-byte key has
 * exactly one base58 spelling that decodes to 32 bytes, so an exact string
 * match is a complete one.
 *
 * For callers: when a send's destination is itself a token account (pasted
 * or scanned in place of a wallet), read that account's owner from the chain
 * and screen the owner too, in the same call. OFAC lists wallets, and a
 * token account is not its owner's address.
 *
 * "listed" wins over an input that isn't an address, so a listed recipient
 * is reported as listed. A list that is missing, unreadable, too old or
 * stamped in the future gives "cannot_say", which callers must treat as a
 * refusal (see permitsSend).
 */
export function screenAddresses(
  load: ListLoad,
  addresses: readonly string[],
  now: number,
): ScreeningVerdict {
  if (!load.ok) return { outcome: 'cannot_say', reason: load.reason };
  const stale = staleness(load.list, now);
  if (stale !== null) return { outcome: 'cannot_say', reason: stale };
  const stamp = { publishedOn: load.list.publishedOn, fetchedAt: load.list.fetchedAt };
  const listed = new Set(load.list.solanaAddresses);
  if (addresses.some((address) => listed.has(address))) return { outcome: 'listed', list: stamp };
  if (addresses.length === 0 || !addresses.every(isSolanaAddress)) {
    return { outcome: 'cannot_say', reason: 'not_an_address' };
  }
  return { outcome: 'clear', list: stamp };
}

function staleness(list: SanctionsList, now: number): CannotSayReason | null {
  const age = now - list.fetchedAt;
  if (age < -MAX_CLOCK_AHEAD_MS) return 'list_clock_ahead';
  if (age > MAX_LIST_AGE_MS) return 'list_too_old';
  return null;
}

/** True only for "clear". "cannot_say" never lets a send, a swap or a sign-in through as if clear. */
export function permitsSend(verdict: ScreeningVerdict): boolean {
  return verdict.outcome === 'clear';
}

/** Whose address was screened, for the refusal a screen shows and for the logs. */
export type ScreenedParty = 'own_wallet' | 'recipient';

/** A refusal a screen translates: a key under "Screening" in the message files. */
export type ScreeningRefusal = 'own_wallet_blocked' | 'recipient_blocked' | 'check_unavailable';

/** The refusal to show for a verdict, or null when it is clear. */
export function screeningRefusal(
  verdict: ScreeningVerdict,
  party: ScreenedParty,
): ScreeningRefusal | null {
  if (verdict.outcome === 'clear') return null;
  if (verdict.outcome === 'cannot_say') return 'check_unavailable';
  return party === 'own_wallet' ? 'own_wallet_blocked' : 'recipient_blocked';
}

/**
 * Fields for a log line about a screening: whose address it was, the
 * outcome, and the list's date and fetch time. Never the address, so a log
 * can't tie a user to a refusal by address.
 */
export function screeningLogFields(
  party: ScreenedParty,
  verdict: ScreeningVerdict,
): Record<string, LogValue> {
  if (verdict.outcome === 'cannot_say') {
    return { party, outcome: verdict.outcome, reason: verdict.reason };
  }
  return {
    party,
    outcome: verdict.outcome,
    listPublishedOn: verdict.list.publishedOn,
    listFetchedAt: new Date(verdict.list.fetchedAt).toISOString(),
  };
}
