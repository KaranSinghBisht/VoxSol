import { describe, expect, it, vi } from 'vitest';
import type { SanctionsList, SanctionsListStore } from '../sanctions-list';
import type { Fetch } from '../server/download';
import { SDN_ZIP_URL } from '../server/fetch-list';
import {
  refreshLogFields,
  refreshNeedsAlert,
  refreshSanctionsList,
  type RefreshOutcome,
} from '../server/refresh';
import { urlOf } from './fetch-helpers';
import { FULL_ADDRESS_COUNT, FULL_SIZE, grownSdn, LISTED_SOLANA, SDN_CUT } from './sdn-fixture';
import { buildZip } from './zip-builder';

const NOW = Date.UTC(2026, 11, 7, 23, 10);
const DAY = 24 * 60 * 60 * 1000;
const STAMP = { lastModified: '2026-12-02T14:33:12.000Z', etag: '"9f16afc9ae4af5bd"' };

/** The cut grown to the full list's 19,630 entries with copies of its own entries. */
const FULL_XML = grownSdn(FULL_SIZE);
const FULL_ZIP = zipOf(FULL_XML);

function zipOf(xml: string, name = 'SDN.XML'): Uint8Array {
  return buildZip([{ name, content: new TextEncoder().encode(xml) }]);
}

/** The list a successful refresh of FULL_XML stores, fetched at `fetchedAt`. */
function fullList(fetchedAt: number): SanctionsList {
  return {
    publishedOn: '2026-12-02',
    fetchedAt,
    recordCount: 19_630,
    digitalCurrencyAddressCount: FULL_ADDRESS_COUNT,
    solanaAddresses: [...LISTED_SOLANA],
  };
}

/** OFAC's service answering with the file, with storage's Last-Modified and ETag. */
function serving(body: Uint8Array, status = 200) {
  const headers = { 'last-modified': 'Wed, 02 Dec 2026 14:33:12 GMT', etag: STAMP.etag };
  return vi.fn<Fetch>(() =>
    Promise.resolve(new Response(new Blob([body.slice()]), { status, headers })),
  );
}

function memoryStore(initial: unknown = null) {
  let stored = initial;
  return {
    read: vi.fn<SanctionsListStore['read']>(() => Promise.resolve(stored)),
    write: vi.fn<SanctionsListStore['write']>((list) => {
      stored = list;
      return Promise.resolve();
    }),
    current: () => stored,
  };
}

function refresh(store: SanctionsListStore, fetchImpl: Fetch): Promise<RefreshOutcome> {
  return refreshSanctionsList({ store, fetch: fetchImpl, now: () => NOW });
}

describe('refreshSanctionsList', () => {
  it('downloads the zipped SDN.XML from OFAC and stores the Solana addresses', async () => {
    const store = memoryStore();
    const fetchImpl = serving(FULL_ZIP);
    const outcome = await refresh(store, fetchImpl);
    expect(outcome).toEqual({
      status: 'updated',
      list: fullList(NOW),
      listedMints: [],
      download: STAMP,
    });
    expect(store.current()).toEqual(fullList(NOW));
    expect(urlOf(fetchImpl.mock.calls[0]?.[0])).toBe(SDN_ZIP_URL);
    expect(refreshNeedsAlert(outcome)).toBe(false);
  });

  it('confirms an unchanged publication and moves its fetch time forward', async () => {
    const store = memoryStore(fullList(NOW - DAY));
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome.status).toBe('unchanged');
    expect(store.current()).toEqual(fullList(NOW));
    expect(refreshNeedsAlert(outcome)).toBe(false);
  });

  it('takes a newer publication', async () => {
    const store = memoryStore({ ...fullList(NOW - DAY), publishedOn: '2026-11-23' });
    expect((await refresh(store, serving(FULL_ZIP))).status).toBe('updated');
    expect(store.current()).toEqual(fullList(NOW));
  });

  it('stores the list and alerts when a beta token mint is listed', async () => {
    const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const withMint = FULL_XML.replace('6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U', usdc);
    const outcome = await refresh(memoryStore(), serving(zipOf(withMint)));
    expect(outcome).toMatchObject({ status: 'updated', listedMints: ['USDC'] });
    expect(refreshNeedsAlert(outcome)).toBe(true);
  });
});

describe('refreshSanctionsList keeps the last good list, and alerts', () => {
  const lastGood = fullList(NOW - DAY);

  async function kept(fetchImpl: Fetch, stored: unknown = lastGood) {
    const store = memoryStore(stored);
    const outcome = await refresh(store, fetchImpl);
    expect(store.write).not.toHaveBeenCalled();
    expect(store.current()).toBe(stored);
    expect(refreshNeedsAlert(outcome)).toBe(true);
    return outcome;
  }

  it('when the new list is much smaller', async () => {
    const smaller = zipOf(grownSdn({ plain: 15_000, withAddresses: 180 }));
    expect(await kept(serving(smaller))).toMatchObject({ problem: 'shrank', lastGood });
  });

  it.each([
    ['too few entries', grownSdn({ plain: 9_000, withAddresses: 180 })],
    ['too few digital currency addresses', grownSdn({ plain: 19_625 })],
    ['only the five entries of the cut', SDN_CUT],
  ])('when a first list has %s', async (_label, xml) => {
    const outcome = await kept(serving(zipOf(xml)), null);
    expect(outcome).toMatchObject({ problem: 'too_small', lastGood: null });
  });

  it('when a first list has every label renamed, so the parser finds no address', async () => {
    const renamed = FULL_XML.replaceAll('Digital Currency', 'Virtual Asset');
    const outcome = await kept(serving(zipOf(renamed)), null);
    expect(outcome).toMatchObject({ problem: 'cross_check_mismatch', lastGood: null });
  });

  it('when an address labelled SOL is unreadable', async () => {
    const broken = FULL_XML.replace('6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U', '6wjqWWra');
    expect(await kept(serving(zipOf(broken)))).toMatchObject({ problem: 'unreadable_solana_ids' });
  });

  it('when the text holds a key the parser missed', async () => {
    const renamed = FULL_XML.replace(
      'Digital Currency Address - SOL</idType>\r\n        <idNumber>6wjq',
      'Wallet - SOL</idType>\r\n        <idNumber>6wjq',
    );
    expect(await kept(serving(zipOf(renamed)))).toMatchObject({ problem: 'cross_check_mismatch' });
  });

  it('when the publication is older than the one kept', async () => {
    const newer = { ...lastGood, publishedOn: '2026-12-04' };
    expect(await kept(serving(FULL_ZIP), newer)).toMatchObject({ problem: 'older_than_last_good' });
  });

  it.each([
    [
      'Treasury is down',
      vi.fn<Fetch>(() => Promise.reject(new TypeError('fetch failed'))),
      'download_network',
    ],
    ['Treasury answers 503', serving(new Uint8Array(0), 503), 'download_status'],
    ['the zip is cut short', serving(FULL_ZIP.subarray(0, FULL_ZIP.length / 2)), 'zip_not_zip'],
    ['the zip holds another file', serving(zipOf(FULL_XML, 'sdn.xml')), 'zip_unexpected_name'],
    ['the XML inside is cut short', serving(zipOf(FULL_XML.slice(0, -5_000))), 'truncated'],
  ])('when %s', async (_label, fetchImpl, problem) => {
    expect(await kept(fetchImpl)).toMatchObject({ status: 'kept_last_good', problem, lastGood });
  });

  it('when the store cannot be read, without downloading', async () => {
    const fetchImpl = serving(FULL_ZIP);
    const store = { read: () => Promise.reject(new Error('timeout')), write: vi.fn() };
    const outcome = await refresh(store, fetchImpl);
    expect(outcome).toEqual({
      status: 'kept_last_good',
      problem: 'store_unavailable',
      lastGood: null,
      download: null,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(refreshNeedsAlert(outcome)).toBe(true);
  });

  it('when the store holds something that is not a list, without replacing it', async () => {
    const fetchImpl = serving(FULL_ZIP);
    const outcome = await kept(fetchImpl, { version: 0, addresses: 'damaged' });
    expect(outcome).toMatchObject({ problem: 'stored_list_damaged', lastGood: null });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('when the new list could not be written', async () => {
    const store = {
      read: () => Promise.resolve(lastGood),
      write: () => Promise.reject(new Error('read only')),
    };
    expect(await refresh(store, serving(FULL_ZIP))).toEqual({
      status: 'kept_last_good',
      problem: 'store_write_failed',
      lastGood,
      download: STAMP,
    });
  });
});

describe('refreshLogFields', () => {
  it('logs counts, dates and the file stamp, never an address', () => {
    const outcome: RefreshOutcome = {
      status: 'updated',
      list: fullList(NOW),
      listedMints: [],
      download: STAMP,
    };
    const fields = refreshLogFields(outcome);
    expect(fields).toEqual({
      status: 'updated',
      publishedOn: '2026-12-02',
      recordCount: 19_630,
      digitalCurrencyAddresses: FULL_ADDRESS_COUNT,
      solanaAddresses: 4,
      listedMints: '',
      alert: false,
      downloadLastModified: STAMP.lastModified,
      downloadEtag: STAMP.etag,
    });
    for (const address of LISTED_SOLANA) expect(JSON.stringify(fields)).not.toContain(address);
  });

  it('logs the problem, the list still in use, and the alert', () => {
    const outcome: RefreshOutcome = {
      status: 'kept_last_good',
      problem: 'download_timeout',
      lastGood: fullList(NOW - DAY),
      download: null,
    };
    expect(refreshLogFields(outcome)).toEqual({
      status: 'kept_last_good',
      problem: 'download_timeout',
      lastGoodPublishedOn: '2026-12-02',
      lastGoodFetchedAt: '2026-12-06T23:10:00.000Z',
      alert: true,
      downloadLastModified: null,
      downloadEtag: null,
    });
  });
});
