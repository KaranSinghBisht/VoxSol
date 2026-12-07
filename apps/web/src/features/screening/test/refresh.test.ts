import { describe, expect, it, vi } from 'vitest';
import type { SanctionsList, SanctionsListStore } from '../sanctions-list';
import type { Fetch } from '../server/download';
import {
  refreshLogFields,
  refreshSanctionsList,
  SDN_ZIP_URL,
  type RefreshOutcome,
} from '../server/refresh';
import { LISTED_SOLANA, SDN_CUT, sdnWithExtraEntries } from './sdn-fixture';
import { buildZip } from './zip-builder';

const NOW = Date.UTC(2026, 11, 7, 23, 10);
const DAY = 24 * 60 * 60 * 1000;

/** The cut grown to the full list's 19,630 entries with copies of its entry that has no address. */
const FULL_XML = sdnWithExtraEntries(19_625);
const FULL_ZIP = zipOf(FULL_XML);

function zipOf(xml: string): Uint8Array {
  return buildZip([{ name: 'SDN.XML', content: new TextEncoder().encode(xml) }]);
}

/** The list a successful refresh of FULL_XML stores, fetched at `fetchedAt`. */
function fullList(fetchedAt: number): SanctionsList {
  return {
    publishedOn: '2026-12-02',
    fetchedAt,
    recordCount: 19_630,
    digitalCurrencyAddressCount: 22,
    solanaAddresses: [...LISTED_SOLANA],
    unreadableSolanaIds: 0,
  };
}

function serving(body: Uint8Array, status = 200) {
  return vi.fn<Fetch>(() => Promise.resolve(new Response(new Blob([body.slice()]), { status })));
}

function memoryStore(initial: unknown = null) {
  let stored = initial;
  const store = {
    read: vi.fn<SanctionsListStore['read']>(() => Promise.resolve(stored)),
    write: vi.fn<SanctionsListStore['write']>((list) => {
      stored = list;
      return Promise.resolve();
    }),
    current: () => stored,
  };
  return store;
}

function refresh(store: SanctionsListStore, fetchImpl: Fetch, now = NOW): Promise<RefreshOutcome> {
  return refreshSanctionsList({ store, fetch: fetchImpl, now: () => now });
}

describe('refreshSanctionsList', () => {
  it('downloads the zipped SDN.XML from OFAC and stores the Solana addresses', async () => {
    const store = memoryStore();
    const fetchImpl = serving(FULL_ZIP);
    const outcome = await refresh(store, fetchImpl);
    expect(outcome).toEqual({ status: 'updated', list: fullList(NOW), listedMints: [] });
    expect(store.current()).toEqual(fullList(NOW));
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(SDN_ZIP_URL);
  });

  it('confirms an unchanged publication and moves its fetch time forward', async () => {
    const store = memoryStore(fullList(NOW - DAY));
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome.status).toBe('unchanged');
    expect(store.current()).toEqual(fullList(NOW));
  });

  it('takes a newer publication', async () => {
    const store = memoryStore({ ...fullList(NOW - DAY), publishedOn: '2026-11-23' });
    expect((await refresh(store, serving(FULL_ZIP))).status).toBe('updated');
    expect(store.current()).toEqual(fullList(NOW));
  });

  it('refuses to replace a good list with a much smaller one, and keeps the good one', async () => {
    const lastGood = fullList(NOW - DAY);
    const store = memoryStore(lastGood);
    const smaller = zipOf(sdnWithExtraEntries(15_000));
    expect(await refresh(store, serving(smaller))).toEqual({
      status: 'kept_last_good',
      problem: 'shrank',
      lastGood,
    });
    expect(store.write).not.toHaveBeenCalled();
    expect(store.current()).toBe(lastGood);
  });

  it('refuses a first list that is too small to be the SDN list', async () => {
    const store = memoryStore();
    const outcome = await refresh(store, serving(zipOf(SDN_CUT)));
    expect(outcome).toMatchObject({ status: 'kept_last_good', problem: 'shrank' });
    expect(store.write).not.toHaveBeenCalled();
  });

  it('refuses an older publication than the one kept', async () => {
    const store = memoryStore({ ...fullList(NOW - DAY), publishedOn: '2026-12-04' });
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome).toMatchObject({ status: 'kept_last_good', problem: 'older_than_last_good' });
    expect(store.write).not.toHaveBeenCalled();
  });

  it('reports a listed beta token mint', async () => {
    const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const withMint = FULL_XML.replace('6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U', usdc);
    const outcome = await refresh(memoryStore(), serving(zipOf(withMint)));
    expect(outcome).toMatchObject({ status: 'updated', listedMints: ['USDC'] });
  });
});

describe('refreshSanctionsList keeps the last good list when the download fails', () => {
  const lastGood = fullList(NOW - DAY);
  const truncatedXml = zipOf(FULL_XML.slice(0, FULL_XML.length - 5_000));

  it.each([
    [
      'Treasury is down',
      vi.fn<Fetch>(() => Promise.reject(new TypeError('fetch failed'))),
      'download_network',
    ],
    ['Treasury answers 503', serving(new Uint8Array(0), 503), 'download_status'],
    ['the zip is cut short', serving(FULL_ZIP.subarray(0, FULL_ZIP.length / 2)), 'zip_not_zip'],
    ['the XML inside is cut short', serving(truncatedXml), 'truncated'],
    [
      'the body is an HTML page',
      serving(new TextEncoder().encode('<html>Maintenance</html>')),
      'zip_not_zip',
    ],
  ])('when %s', async (_label, fetchImpl, problem) => {
    const store = memoryStore(lastGood);
    expect(await refresh(store, fetchImpl)).toEqual({
      status: 'kept_last_good',
      problem,
      lastGood,
    });
    expect(store.write).not.toHaveBeenCalled();
  });

  it('does not download when the store cannot be read', async () => {
    const fetchImpl = serving(FULL_ZIP);
    const store = { read: () => Promise.reject(new Error('timeout')), write: vi.fn() };
    expect(await refresh(store, fetchImpl)).toEqual({
      status: 'kept_last_good',
      problem: 'store_unavailable',
      lastGood: null,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('says so when the new list could not be written', async () => {
    const store = {
      read: () => Promise.resolve(lastGood),
      write: () => Promise.reject(new Error('read only')),
    };
    expect(await refresh(store, serving(FULL_ZIP))).toEqual({
      status: 'kept_last_good',
      problem: 'store_unavailable',
      lastGood,
    });
  });

  it('replaces a stored copy that no longer reads as a list', async () => {
    const store = memoryStore({ version: 0, addresses: 'damaged' });
    expect((await refresh(store, serving(FULL_ZIP))).status).toBe('updated');
    expect(store.current()).toEqual(fullList(NOW));
  });
});

describe('refreshLogFields', () => {
  it('logs counts and dates, never an address', () => {
    const fields = refreshLogFields({ status: 'updated', list: fullList(NOW), listedMints: [] });
    expect(fields).toEqual({
      status: 'updated',
      publishedOn: '2026-12-02',
      recordCount: 19_630,
      digitalCurrencyAddresses: 22,
      solanaAddresses: 4,
      unreadableSolanaIds: 0,
      listedMints: '',
    });
    for (const address of LISTED_SOLANA) expect(JSON.stringify(fields)).not.toContain(address);
  });

  it('logs the problem and the list still in use', () => {
    const outcome: RefreshOutcome = {
      status: 'kept_last_good',
      problem: 'download_timeout',
      lastGood: fullList(NOW - DAY),
    };
    expect(refreshLogFields(outcome)).toEqual({
      status: 'kept_last_good',
      problem: 'download_timeout',
      lastGoodPublishedOn: '2026-12-02',
      lastGoodFetchedAt: '2026-12-06T23:10:00.000Z',
    });
  });
});
