import { vi } from 'vitest';
import { screenAddresses } from '@/features/screening/screen';
import type { ListLoad } from '@/features/screening/sanctions-list';
import type { ScreenAddresses } from '../../route-screening';

/** The server's clock in the route tests. */
export const NOW = Date.parse('2026-12-07T10:00:00.000Z');

/** A signed time `offsetMs` from NOW, as the browser writes it. */
export const signedAt = (offsetMs = 0): string => new Date(NOW + offsetMs).toISOString();

/** Screening as the routes do it (screenAddresses), over a current list naming `listed`. */
export function screeningListing(listed: readonly string[]) {
  const load: ListLoad = {
    ok: true,
    list: {
      publishedOn: '2026-12-05',
      fetchedAt: NOW - 60 * 60 * 1000,
      recordCount: 1,
      digitalCurrencyAddressCount: listed.length,
      solanaAddresses: [...listed].sort(),
    },
  };
  return vi.fn<ScreenAddresses>((addresses) =>
    Promise.resolve(screenAddresses(load, addresses, NOW)),
  );
}

/** Screening with no list to read: every answer is cannot_say. */
export function screeningWithoutList() {
  const load: ListLoad = { ok: false, reason: 'list_unavailable' };
  return vi.fn<ScreenAddresses>((addresses) =>
    Promise.resolve(screenAddresses(load, addresses, NOW)),
  );
}
