import { describe, expect, it, vi } from 'vitest';
import type { Fetch } from '../server/download';
import { refreshNeedsAlert } from '../server/refresh';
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
import { grownSdn, SDN_CUT } from './sdn-fixture';

/**
 * A refresh refuses only a file that can't be fetched or isn't what it
 * claims to be, and a store it can't use. The last good list stays, and
 * every refusal alerts.
 */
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
    [
      'every label renamed, so the parser counts no address',
      FULL_XML.replaceAll('Digital Currency', 'Virtual Asset'),
    ],
    ['only the five entries of the cut', SDN_CUT],
  ])('when a first list has %s', async (_label, xml) => {
    const outcome = await kept(serving(zipOf(xml)), null);
    expect(outcome).toMatchObject({ problem: 'too_small', lastGood: null });
  });

  it('when a download meant to replace a damaged store is too small', async () => {
    const damaged = { version: 0, addresses: 'damaged' };
    const outcome = await kept(serving(zipOf(SDN_CUT)), damaged);
    expect(outcome).toMatchObject({ problem: 'too_small', lastGood: null });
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
