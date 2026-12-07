import { vi } from 'vitest';
import type { ListWriteResult, SanctionsList, SanctionsListStore } from '../sanctions-list';
import type { Fetch } from '../server/download';
import { refreshSanctionsList, type RefreshOutcome } from '../server/refresh';
import { FULL_ADDRESS_COUNT, FULL_SIZE, grownSdn, LISTED_SOLANA } from './sdn-fixture';
import { buildZip } from './zip-builder';

export const NOW = Date.UTC(2026, 11, 7, 23, 10);
export const DAY = 24 * 60 * 60 * 1000;
export const STAMP = { lastModified: '2026-12-02T14:33:12.000Z', etag: '"9f16afc9ae4af5bd"' };

/** The cut grown to the full list's 19,630 entries with copies of its own entries. */
export const FULL_XML = grownSdn(FULL_SIZE);
export const FULL_ZIP = zipOf(FULL_XML);

export function zipOf(xml: string, name = 'SDN.XML'): Uint8Array {
  return buildZip([{ name, content: new TextEncoder().encode(xml) }]);
}

/** The list a successful refresh of FULL_XML stores, fetched at `fetchedAt`. */
export function fullList(fetchedAt: number): SanctionsList {
  return {
    publishedOn: '2026-12-02',
    fetchedAt,
    recordCount: 19_630,
    digitalCurrencyAddressCount: FULL_ADDRESS_COUNT,
    solanaAddresses: [...LISTED_SOLANA],
  };
}

/** OFAC's service answering with the file, with storage's Last-Modified and ETag. */
export function serving(body: Uint8Array, status = 200) {
  const headers = { 'last-modified': 'Wed, 02 Dec 2026 14:33:12 GMT', etag: STAMP.etag };
  return vi.fn<Fetch>(() =>
    Promise.resolve(new Response(new Blob([body.slice()]), { status, headers })),
  );
}

/**
 * A store in memory. It writes every list it is given and answers its
 * warnings as new (or clear without any), like a store whose memory is
 * empty; `answer` replaces that, to play a store that holds a newer list or
 * remembers the warnings.
 */
export function memoryStore(initial: unknown = null, answer?: ListWriteResult) {
  let stored = initial;
  return {
    read: vi.fn<SanctionsListStore['read']>(() => Promise.resolve(stored)),
    write: vi.fn<SanctionsListStore['write']>((list, details) => {
      const result: ListWriteResult = answer ?? {
        written: true,
        memory: details.warnings.length > 0 ? 'new' : 'clear',
      };
      if (result.written) stored = list;
      return Promise.resolve(result);
    }),
    current: () => stored,
  };
}

export function refresh(store: SanctionsListStore, fetchImpl: Fetch): Promise<RefreshOutcome> {
  return refreshSanctionsList({ store, fetch: fetchImpl, now: () => NOW });
}
