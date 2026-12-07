import { describe, expect, it } from 'vitest';
import { keysRemoved, refreshLogFields, refreshNeedsAlert } from '../server/refresh';
import { DAY, FULL_ZIP, fullList, memoryStore, NOW, refresh, serving } from './refresh-helpers';
import { LISTED_SOLANA } from './sdn-fixture';

/** A valid address that isn't in the fixture's file: the System Program's. */
const DELISTED = '11111111111111111111111111111111';

describe('a refresh whose list lacks an address the last good list had', () => {
  it('stores the new list, warns keys_removed with the count, and alerts', async () => {
    const lastGood = {
      ...fullList(NOW - DAY),
      solanaAddresses: [...LISTED_SOLANA, DELISTED].sort(),
    };
    const store = memoryStore(lastGood);
    const outcome = await refresh(store, serving(FULL_ZIP));
    expect(outcome).toMatchObject({
      status: 'updated',
      keysRemoved: 1,
      warnings: ['keys_removed'],
    });
    expect(store.current()).toEqual(fullList(NOW));
    expect(refreshNeedsAlert(outcome)).toBe(true);
    const fields = refreshLogFields(outcome);
    expect(fields).toMatchObject({ keysRemoved: 1, warnings: 'keys_removed' });
    expect(JSON.stringify(fields)).not.toContain(DELISTED);
  });

  it('warns nothing when the same addresses come back', async () => {
    const outcome = await refresh(memoryStore(fullList(NOW - DAY)), serving(FULL_ZIP));
    expect(outcome).toMatchObject({ status: 'unchanged', keysRemoved: 0, warnings: [] });
  });

  it('warns nothing for a first list: there was nothing to remove', async () => {
    const outcome = await refresh(memoryStore(), serving(FULL_ZIP));
    expect(outcome).toMatchObject({ status: 'updated', keysRemoved: 0, warnings: [] });
  });
});

describe('keysRemoved', () => {
  it('counts only the addresses that left, not the ones that arrived', () => {
    const [a, b, c, d] = LISTED_SOLANA;
    const before = { ...fullList(NOW), solanaAddresses: [a, b, c] };
    const after = { ...fullList(NOW), solanaAddresses: [a, d] };
    expect(keysRemoved(before, after)).toBe(2);
    expect(keysRemoved(after, before)).toBe(1);
    expect(keysRemoved(null, after)).toBe(0);
  });
});
