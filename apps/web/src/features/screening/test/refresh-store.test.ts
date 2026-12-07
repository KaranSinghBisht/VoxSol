import { describe, expect, it } from 'vitest';
import { refreshLogFields, refreshNeedsAlert } from '../server/refresh';
import { listFingerprint, warningSignature } from '../server/warning-signature';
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
import { LISTED_SOLANA } from './sdn-fixture';

const SHELBIT_SOL = '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const DELISTED = '11111111111111111111111111111111';

describe('what the refresh hands the store', () => {
  it("the list with the download's Last-Modified and ETag, and no warnings", async () => {
    const store = memoryStore();
    await refresh(store, serving(FULL_ZIP));
    expect(store.write).toHaveBeenCalledWith(fullList(NOW), { download: STAMP, warnings: [] });
  });

  it('each warning with what it is about, never an address', async () => {
    const lastGood = {
      ...fullList(NOW - DAY),
      solanaAddresses: [...LISTED_SOLANA, DELISTED].sort(),
    };
    const store = memoryStore(lastGood);
    const xml = FULL_XML.replace(SHELBIT_SOL, USDC);
    const outcome = await refresh(store, serving(zipOf(xml)));
    if (outcome.status !== 'updated') throw new Error(`expected updated, got ${outcome.status}`);
    const details = store.write.mock.calls[0]?.[1];
    expect(details?.warnings).toEqual([
      'listed_mint:USDC',
      `keys_removed:2:${listFingerprint(outcome.list)}`,
    ]);
    expect(outcome.memory).toBe('new');
    for (const address of [...LISTED_SOLANA, DELISTED, USDC]) {
      expect(JSON.stringify(details)).not.toContain(address);
    }
  });
});

describe('a store that already holds a newer list', () => {
  it('keeps it, and the refresh reports superseded, without alerting', async () => {
    const store = memoryStore(fullList(NOW - DAY), { written: false });
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome).toEqual({ status: 'superseded', list: fullList(NOW), download: STAMP });
    expect(store.current()).toEqual(fullList(NOW - DAY));
    expect(refreshNeedsAlert(outcome)).toBe(false);
    expect(refreshLogFields(outcome)).toEqual({
      status: 'superseded',
      publishedOn: '2026-12-02',
      alert: false,
      downloadLastModified: STAMP.lastModified,
      downloadEtag: STAMP.etag,
    });
  });
});

describe('warningSignature', () => {
  const list = fullList(NOW);

  it('names the mints, so a second listed mint is a different warning', () => {
    const one = warningSignature(['listed_mint'], ['USDT'], 0, list);
    const two = warningSignature(['listed_mint'], ['USDT', 'USDC'], 0, list);
    expect(one).toEqual(['listed_mint:USDT']);
    expect(two).toEqual(['listed_mint:USDC+USDT']);
  });

  it('ties removed keys to their count and to the list they left', () => {
    const fewer = { ...list, solanaAddresses: list.solanaAddresses.slice(1) };
    const [a] = warningSignature(['keys_removed'], [], 1, list);
    const [b] = warningSignature(['keys_removed'], [], 1, fewer);
    expect(a).toMatch(/^keys_removed:1:[0-9a-f]{16}$/);
    expect(a).not.toBe(b);
  });

  it('fingerprints the content only, not the fetch time', () => {
    expect(listFingerprint({ ...list, fetchedAt: NOW + DAY })).toBe(listFingerprint(list));
    expect(listFingerprint({ ...list, recordCount: list.recordCount + 1 })).not.toBe(
      listFingerprint(list),
    );
  });

  it('leaves the other warnings as their names', () => {
    expect(warningSignature(['keys_differ', 'damaged_store_replaced'], [], 0, list)).toEqual([
      'keys_differ',
      'damaged_store_replaced',
    ]);
  });
});
