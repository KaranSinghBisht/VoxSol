import 'server-only';
import type { SanctionsList } from '../sanctions-list';
import type { ParsedSdn } from './sdn-xml';

/**
 * A new download replaces the last good list only if it is at least 90% of
 * its size, counted both in SDN entries and in digital currency addresses.
 * OFAC removes entries too (in 2025 it delisted Tornado Cash and its
 * addresses), but never a tenth of the list at once, while a partial file
 * from a broken publication would. The Solana count alone is too small (4
 * today) to say anything, so a single Solana delisting goes through.
 */
export const MIN_SHARE_OF_LAST_GOOD = 0.9;

/**
 * With no list stored yet there is nothing to compare with, so the first
 * list must hold at least 10,000 entries (19,630 on 2 Dec 2026).
 */
export const MIN_FIRST_RECORD_COUNT = 10_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * - publish_date_ahead: dated more than a day after today, which a real
 *   publication can't be
 * - older_than_last_good: an older publication than the one kept, as from a
 *   stale mirror or cache
 * - shrank: much smaller than the one kept, or too small to be a first list
 */
export type AcceptanceProblem = 'publish_date_ahead' | 'older_than_last_good' | 'shrank';

export type Acceptance =
  | { readonly accept: true; readonly changed: boolean; readonly list: SanctionsList }
  | { readonly accept: false; readonly problem: AcceptanceProblem };

/**
 * Whether a parsed download may replace the last good list, judged at
 * `now`. An accepted list carries `now` as its fetch time; `changed` says
 * whether it differs from the last good one at all, since a refresh that
 * finds the same publication still confirms it is current.
 */
export function judgeDownload(
  sdn: ParsedSdn,
  lastGood: SanctionsList | null,
  now: number,
): Acceptance {
  const problem = problemWith(sdn, lastGood, now);
  if (problem !== null) return { accept: false, problem };
  const list: SanctionsList = { ...sdn, fetchedAt: now };
  return { accept: true, changed: lastGood === null || !sameContent(list, lastGood), list };
}

function problemWith(
  sdn: ParsedSdn,
  lastGood: SanctionsList | null,
  now: number,
): AcceptanceProblem | null {
  const tomorrow = new Date(now + DAY_MS).toISOString().slice(0, 10);
  if (sdn.publishedOn > tomorrow) return 'publish_date_ahead';
  if (lastGood === null) return sdn.recordCount < MIN_FIRST_RECORD_COUNT ? 'shrank' : null;
  if (sdn.publishedOn < lastGood.publishedOn) return 'older_than_last_good';
  const tooFewRecords = sdn.recordCount < lastGood.recordCount * MIN_SHARE_OF_LAST_GOOD;
  const tooFewAddresses =
    sdn.digitalCurrencyAddressCount < lastGood.digitalCurrencyAddressCount * MIN_SHARE_OF_LAST_GOOD;
  return tooFewRecords || tooFewAddresses ? 'shrank' : null;
}

function sameContent(a: SanctionsList, b: SanctionsList): boolean {
  return (
    a.publishedOn === b.publishedOn &&
    a.recordCount === b.recordCount &&
    a.digitalCurrencyAddressCount === b.digitalCurrencyAddressCount &&
    a.unreadableSolanaIds === b.unreadableSolanaIds &&
    a.solanaAddresses.length === b.solanaAddresses.length &&
    a.solanaAddresses.every((address, index) => address === b.solanaAddresses[index])
  );
}
