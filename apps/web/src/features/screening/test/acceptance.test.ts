import { describe, expect, it } from 'vitest';
import type { SanctionsList } from '../sanctions-list';
import {
  judgeDownload,
  MIN_FIRST_ADDRESS_COUNT,
  MIN_FIRST_RECORD_COUNT,
} from '../server/acceptance';
import type { ParsedSdn } from '../server/sdn-xml';
import { LISTED_SOLANA } from './sdn-fixture';

const NOW = Date.UTC(2026, 11, 7, 23, 10);

const SDN: ParsedSdn = {
  publishedOn: '2026-12-02',
  recordCount: 19_630,
  digitalCurrencyAddressCount: 1_082,
  solanaAddresses: [...LISTED_SOLANA],
  unreadableSolanaIds: 0,
};
const LAST_GOOD: SanctionsList = {
  publishedOn: SDN.publishedOn,
  fetchedAt: NOW - 1,
  recordCount: SDN.recordCount,
  digitalCurrencyAddressCount: SDN.digitalCurrencyAddressCount,
  solanaAddresses: SDN.solanaAddresses,
};

function problem(sdn: ParsedSdn, lastGood: SanctionsList | null = LAST_GOOD): string | null {
  const judged = judgeDownload(sdn, lastGood, NOW);
  return judged.accept ? null : judged.problem;
}

describe('judgeDownload', () => {
  it('accepts the same publication, stamped with the time of this refresh', () => {
    expect(judgeDownload(SDN, LAST_GOOD, NOW)).toEqual({
      accept: true,
      changed: false,
      list: { ...LAST_GOOD, fetchedAt: NOW },
    });
  });

  it('marks a list with one Solana address removed as changed, and accepts it', () => {
    const delisted = { ...SDN, solanaAddresses: LISTED_SOLANA.slice(1) };
    expect(judgeDownload(delisted, LAST_GOOD, NOW)).toMatchObject({ accept: true, changed: true });
  });

  // 90% of 19,630 entries is 17,667; of 1,082 addresses, 973.8.
  it('accepts a list down to 90% of the last good one, and refuses below it', () => {
    expect(problem({ ...SDN, recordCount: 17_667 })).toBeNull();
    expect(problem({ ...SDN, recordCount: 17_666 })).toBe('shrank');
    expect(problem({ ...SDN, digitalCurrencyAddressCount: 974 })).toBeNull();
    expect(problem({ ...SDN, digitalCurrencyAddressCount: 973 })).toBe('shrank');
  });

  it('refuses an empty list, with or without a list kept', () => {
    const empty = { ...SDN, recordCount: 0, digitalCurrencyAddressCount: 0, solanaAddresses: [] };
    expect(problem(empty)).toBe('shrank');
    expect(problem(empty, null)).toBe('too_small');
  });

  it('holds a first list to the minimum number of entries', () => {
    expect(problem({ ...SDN, recordCount: MIN_FIRST_RECORD_COUNT }, null)).toBeNull();
    expect(problem({ ...SDN, recordCount: MIN_FIRST_RECORD_COUNT - 1 }, null)).toBe('too_small');
  });

  it('holds a first list to the minimum number of digital currency addresses', () => {
    expect(MIN_FIRST_ADDRESS_COUNT).toBe(500);
    const enough = { ...SDN, digitalCurrencyAddressCount: 500 };
    expect(problem(enough, null)).toBeNull();
    expect(problem({ ...enough, digitalCurrencyAddressCount: 499 }, null)).toBe('too_small');
  });

  it('refuses an older publication than the last good one', () => {
    expect(problem({ ...SDN, publishedOn: '2026-12-01' })).toBe('older_than_last_good');
  });

  it('accepts a date up to a day ahead of the clock, for time zones, and refuses one beyond', () => {
    expect(problem({ ...SDN, publishedOn: '2026-12-08' })).toBeNull();
    expect(problem({ ...SDN, publishedOn: '2026-12-09' })).toBe('publish_date_ahead');
  });
});
