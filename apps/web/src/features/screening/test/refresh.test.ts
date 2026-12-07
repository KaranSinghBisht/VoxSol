import { describe, expect, it } from 'vitest';
import { SDN_ZIP_URL } from '../server/fetch-list';
import { refreshLogFields, refreshNeedsAlert, type RefreshOutcome } from '../server/refresh';
import { urlOf } from './fetch-helpers';
import {
  DAY,
  FULL_XML,
  FULL_ZIP,
  fullList,
  memoryStore,
  NOW,
  refresh,
  serving,
  STAMP,
  zipOf,
} from './refresh-helpers';
import { FULL_ADDRESS_COUNT, LISTED_SOLANA } from './sdn-fixture';

const SHELBIT_SOL = '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U';

describe('refreshSanctionsList stores a good list', () => {
  it('downloads the zipped SDN.XML from OFAC and stores the Solana addresses', async () => {
    const store = memoryStore();
    const fetchImpl = serving(FULL_ZIP);
    const outcome = await refresh(store, fetchImpl);
    expect(outcome).toEqual({
      status: 'updated',
      list: fullList(NOW),
      listedMints: [],
      keysRemoved: 0,
      warnings: [],
      memory: 'clear',
      download: STAMP,
    });
    expect(store.current()).toEqual(fullList(NOW));
    expect(urlOf(fetchImpl.mock.calls[0]?.[0])).toBe(SDN_ZIP_URL);
    expect(refreshNeedsAlert(outcome)).toBe(false);
  });

  it('confirms an unchanged publication and moves its fetch time forward', async () => {
    const store = memoryStore(fullList(NOW - DAY));
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome).toMatchObject({ status: 'unchanged', warnings: [] });
    expect(store.current()).toEqual(fullList(NOW));
    expect(refreshNeedsAlert(outcome)).toBe(false);
  });

  it('takes a newer publication', async () => {
    const store = memoryStore({ ...fullList(NOW - DAY), publishedOn: '2026-11-23' });
    expect((await refresh(store, serving(FULL_ZIP))).status).toBe('updated');
    expect(store.current()).toEqual(fullList(NOW));
  });
});

describe('refreshSanctionsList stores the list and alerts', () => {
  it('when a beta token mint is listed', async () => {
    const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const outcome = await refresh(
      memoryStore(),
      serving(zipOf(FULL_XML.replace(SHELBIT_SOL, usdc))),
    );
    expect(outcome).toMatchObject({
      status: 'updated',
      listedMints: ['USDC'],
      warnings: ['listed_mint'],
    });
    expect(refreshNeedsAlert(outcome)).toBe(true);
  });

  it('when another chain’s address holds a Solana-looking key: both are kept', async () => {
    const stellarStyle = 'GGALNW444N44IAUELAGLNEW6ECGUA62LEC2JECWCEYJUAEUJUJJGN66Y';
    const xlm = `<idType>Digital Currency Address - XLM</idType><idNumber>${stellarStyle}</idNumber>`;
    const xml = FULL_XML.replace(
      '<idType>Website</idType>',
      `${xlm}</id><id><idType>Website</idType>`,
    );
    const store = memoryStore(fullList(NOW - DAY));
    const outcome = await refresh(store, serving(zipOf(xml)));
    const lookAlike = stellarStyle.slice(13);
    expect(outcome).toMatchObject({ status: 'updated', warnings: ['keys_differ'] });
    expect(store.current()).toMatchObject({
      solanaAddresses: [...LISTED_SOLANA, lookAlike].sort(),
    });
    expect(refreshNeedsAlert(outcome)).toBe(true);
  });

  it('when the parser missed a key the text holds: the key is kept', async () => {
    const renamed = FULL_XML.replace(
      'Digital Currency Address - SOL</idType>\r\n        <idNumber>6wjq',
      'Wallet - SOL</idType>\r\n        <idNumber>6wjq',
    );
    const store = memoryStore();
    const outcome = await refresh(store, serving(zipOf(renamed)));
    expect(outcome).toMatchObject({ status: 'updated', warnings: ['keys_differ'] });
    expect(store.current()).toMatchObject({ solanaAddresses: LISTED_SOLANA });
  });

  it('when an address labelled SOL is unreadable: the last good addresses stay', async () => {
    const store = memoryStore(fullList(NOW - DAY));
    const broken = FULL_XML.replace(SHELBIT_SOL, '6wjqWWra');
    const outcome = await refresh(store, serving(zipOf(broken)));
    expect(outcome).toMatchObject({ status: 'unchanged', warnings: ['unreadable_solana_ids'] });
    expect(store.current()).toEqual(fullList(NOW));
    expect(refreshNeedsAlert(outcome)).toBe(true);
  });

  it('when the store was damaged: a list held to the first-list rules replaces it', async () => {
    const store = memoryStore({ version: 0, addresses: 'damaged' });
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome).toMatchObject({ status: 'updated', warnings: ['damaged_store_replaced'] });
    expect(store.current()).toEqual(fullList(NOW));
    expect(refreshNeedsAlert(outcome)).toBe(true);
  });
});

describe('refreshLogFields', () => {
  it('logs counts, dates, warnings and the file stamp, never an address', () => {
    const outcome: RefreshOutcome = {
      status: 'updated',
      list: fullList(NOW),
      listedMints: [],
      keysRemoved: 0,
      warnings: ['keys_differ'],
      memory: 'new',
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
      keysRemoved: 0,
      warnings: 'keys_differ',
      memory: 'new',
      alert: true,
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
