import 'server-only';
import type { ScreeningError } from '@/features/auth/api-errors';
import { screenAddresses, type ScreeningVerdict } from '@/features/screening/screen';
import { loadScreeningList } from '@/features/screening/server/list-cache';

/** Screens addresses at request time: clear, listed or cannot say (features/screening). */
export type ScreenAddresses = (addresses: readonly string[]) => Promise<ScreeningVerdict>;

/**
 * The rule a write route declares for the addresses it screens (required
 * in its spec, so no route forgets to decide):
 * - `clear_only`: only a clear answer passes. Listed is `address_blocked`,
 *   cannot say is `screening_unavailable`. For anything that moves money.
 * - `refuse_listed`: listed is `address_blocked`; cannot say passes. For
 *   first use and saving a contact, where nothing moves yet and every
 *   money route screens again under `clear_only`.
 * - `none`: the route screens nothing; asking to screen is a bug.
 */
export type ScreeningRule = 'clear_only' | 'refuse_listed' | 'none';

/** What a screening came to under the route's rule: the verdict, and the refusal if any. */
export type Screened =
  | { readonly ok: true; readonly verdict: ScreeningVerdict }
  | { readonly ok: false; readonly verdict: ScreeningVerdict; readonly error: ScreeningError };

/** Applies `rule` to a verdict. The one place a screening answer becomes a refusal. */
export function screeningOutcome(rule: ScreeningRule, verdict: ScreeningVerdict): Screened {
  if (rule === 'none') throw new Error('This route declared no screening.');
  if (verdict.outcome === 'listed') return { ok: false, verdict, error: 'address_blocked' };
  if (verdict.outcome === 'cannot_say' && rule === 'clear_only') {
    return { ok: false, verdict, error: 'screening_unavailable' };
  }
  return { ok: true, verdict };
}

/**
 * Screening as the routes use it: the stored sanctions list, cached for a
 * minute per server instance (list-cache.ts), judged by the server's clock.
 * Without a database the list is unavailable, so the answer is cannot_say.
 */
export const screenWithStoredList: ScreenAddresses = async (addresses) =>
  screenAddresses(await loadScreeningList(), addresses, Date.now());

/**
 * A screening answer for an audit entry: the outcome, and a short note
 * (the list's publication date, or why it couldn't say). Never the address.
 */
export function screeningAuditFields(verdict: ScreeningVerdict | null): {
  readonly screening: ScreeningVerdict['outcome'] | null;
  readonly screeningNote: string | null;
} {
  if (verdict === null) return { screening: null, screeningNote: null };
  if (verdict.outcome === 'cannot_say') {
    return { screening: verdict.outcome, screeningNote: verdict.reason };
  }
  return { screening: verdict.outcome, screeningNote: verdict.list.publishedOn };
}
