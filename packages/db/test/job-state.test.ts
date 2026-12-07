import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import { createProposal, getProposal } from '../src/proposals/proposals.ts';
import { readSanctionsList, writeSanctionsList } from '../src/sanctions/sanctions-list.ts';
import { ageProposal } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, newUser, swapProposal } from './support/fixtures.ts';

/**
 * Migration 0009, which apps/web's scheduled jobs call by name: the
 * sanctions refresh's memory of the warnings it raised, and the expiry of
 * every user's overdue proposals at once.
 */

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function note(warnings: string): Promise<string> {
  const rows = await database.app<{ memory: string }[]>`
    select voxsol.note_sanctions_warnings(${warnings}) as memory
  `;
  return rows[0]?.memory ?? 'no answer';
}

/** The DbError code a call fails with, or 'succeeded'. */
async function failureOf(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

/** Moves the last alert `days` into the past, as the owner: every time is the database's. */
async function ageAlert(days: number): Promise<void> {
  await database.asOwner(async (sql) => {
    await sql`
      update voxsol.sanctions_list
      set alerted_at = alerted_at - make_interval(days => ${days})
    `;
  });
}

const LIST = {
  publishedOn: '2026-12-04',
  fetchedAt: Date.UTC(2026, 11, 7, 3, 17),
  recordCount: 18_210,
  digitalCurrencyAddressCount: 1_204,
  solanaAddresses: [address('sdn-a'), address('sdn-b')].sort(),
};

describe('voxsol.note_sanctions_warnings', () => {
  it('raises warnings it has nowhere to remember, and clears quietly, before any list', async () => {
    expect(await note('keys_differ')).toBe('no_list');
    expect(await note('')).toBe('clear');
  });

  it('raises a warning once, then stays quiet while it stands', async () => {
    await writeSanctionsList(database.app, LIST);
    expect(await note('keys_differ')).toBe('new');
    expect(await note('keys_differ')).toBe('repeat');
    expect(await note('keys_differ')).toBe('repeat');
  });

  it('raises again as soon as the set of warnings changes, either way', async () => {
    expect(await note('keys_differ,listed_mint')).toBe('new');
    expect(await note('keys_differ,listed_mint')).toBe('repeat');
    expect(await note('keys_differ')).toBe('new');
  });

  it('reminds once a week while the same warnings stand, by the database clock', async () => {
    await ageAlert(6);
    expect(await note('keys_differ')).toBe('repeat');
    await ageAlert(1);
    expect(await note('keys_differ')).toBe('reminder');
    expect(await note('keys_differ')).toBe('repeat');
  });

  it('forgets the warnings after a clean run, so their return is new', async () => {
    expect(await note('')).toBe('clear');
    expect(await note('')).toBe('clear');
    expect(await note('keys_differ')).toBe('new');
  });

  it('keeps its memory when the list is replaced, and stays out of its checksum', async () => {
    await writeSanctionsList(database.app, { ...LIST, publishedOn: '2026-12-05' });
    expect((await readSanctionsList(database.app)).status).toBe('ok');
    expect(await note('keys_differ')).toBe('repeat');
  });

  it('refuses anything but sorted-looking warning names', async () => {
    const bad = ['Keys_Differ', 'keys differ', 'keys_differ,', ',keys_differ', 'x'.repeat(65)];
    for (const warnings of bad) {
      expect(await failureOf(() => note(warnings))).toBe('invalid_input');
    }
  });

  it('is the only way the app can write the memory or its time', async () => {
    const write = (): Promise<unknown> =>
      database.app`update voxsol.sanctions_list set alerted_at = '2000-01-01'`;
    expect(await failureOf(write)).toBe('permission_denied');
    const forget = (): Promise<unknown> =>
      database.app`update voxsol.sanctions_list set alert_warnings = ''`;
    expect(await failureOf(forget)).toBe('permission_denied');
  });
});

describe('voxsol.expire_all_overdue_proposals', () => {
  it("expires every user's overdue pending proposals, and only those", async () => {
    const [alice, bob] = [await newUser(database.app), await newUser(database.app)];
    const aliceOld = await createProposal(database.app, alice.id, swapProposal());
    const bobOld = await createProposal(database.app, bob.id, swapProposal());
    const bobFresh = await createProposal(database.app, bob.id, swapProposal());
    await ageProposal(database, aliceOld.id, 11);
    await ageProposal(database, bobOld.id, 11);
    const rows = await database.app<{ expired: string }[]>`
      select voxsol.expire_all_overdue_proposals() as expired
    `;
    expect(rows[0]?.expired).toBe('2');
    expect((await getProposal(database.app, alice.id, aliceOld.id))?.status).toBe('expired');
    expect((await getProposal(database.app, bob.id, bobOld.id))?.status).toBe('expired');
    expect((await getProposal(database.app, bob.id, bobFresh.id))?.status).toBe('pending');
  });

  it('finds nothing left to do when run again at once', async () => {
    const rows = await database.app<{ expired: string }[]>`
      select voxsol.expire_all_overdue_proposals() as expired
    `;
    expect(rows[0]?.expired).toBe('0');
  });
});
