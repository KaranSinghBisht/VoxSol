import 'server-only';
import type { LogValue } from '@/observability/server-log';
import { screenAddresses, type ScreeningVerdict } from '@/features/screening/screen';
import { loadScreeningList } from '@/features/screening/server/list-cache';

/** Screens addresses at request time: clear, listed or cannot say (features/screening). */
export type ScreenAddresses = (addresses: readonly string[]) => Promise<ScreeningVerdict>;

/**
 * Screening as the routes use it: the stored sanctions list, cached for a
 * minute per server instance (list-cache.ts), judged by the server's clock.
 * Without a database the list is unavailable, so the answer is cannot_say.
 */
export const screenWithStoredList: ScreenAddresses = async (addresses) =>
  screenAddresses(await loadScreeningList(), addresses, Date.now());

/**
 * A screening answer for an audit fact: the outcome, and either why it
 * couldn't say or which list answered. Never the address screened.
 */
export function screeningAuditFields(verdict: ScreeningVerdict): Record<string, LogValue> {
  if (verdict.outcome === 'cannot_say') {
    return { screening: verdict.outcome, screeningReason: verdict.reason };
  }
  return { screening: verdict.outcome, listPublishedOn: verdict.list.publishedOn };
}
