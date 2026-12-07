import { verifyAuditChain } from '../src/audit/audit-log.ts';
import { expireOverdueIn } from '../src/proposals/expiry.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import {
  createProposal,
  expireAllOverdueProposals,
  getProposal,
} from '../src/proposals/proposals.ts';
import { recordSanctionsList, type SanctionsListWrite } from '../src/sanctions/record-list.ts';
import {
  readSanctionsList,
  type SanctionsDownload,
  type SanctionsListRecord,
} from '../src/sanctions/sanctions-list.ts';
import { ageProposal, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, expectDbError, newUser, swapProposal } from './support/fixtures.ts';

/**
 * Migration 0009 and the functions apps/web's scheduled jobs call: storing
 * an accepted sanctions list with its warnings in one transaction, never
 * over a newer one, and expiring every user's overdue proposals at once.
 */

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 7, 2, 10);
const [A = '', B = '', C = ''] = [address('sdn-a'), address('sdn-b'), address('sdn-c')].sort();

function list(publishedOn: string, fetchedAt: number, keys: string[]): SanctionsListRecord {
  return {
    publishedOn,
    fetchedAt,
    recordCount: 18_210,
    digitalCurrencyAddressCount: 1_204,
    solanaAddresses: [...keys].sort(),
  };
}

const NO_HEADERS: SanctionsDownload = { lastModified: null, etag: null };

function record(
  stored: SanctionsListRecord,
  warnings: string[] = [],
  download: SanctionsDownload = NO_HEADERS,
) {
  const write: SanctionsListWrite = { download, warnings };
  return recordSanctionsList(database.app, stored, write);
}

async function storedPublication(): Promise<string | null> {
  const stored = await readSanctionsList(database.app);
  return stored.status === 'ok' ? stored.list.publishedOn : stored.status;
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

/** The DbError code a call fails with, or 'succeeded'. */
async function failureOf(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('recordSanctionsList: the warnings memory', () => {
  const first = list('2026-12-04', T0, [A, B]);

  it('stores the first list with its download headers, and raises its warning', async () => {
    const headers = { lastModified: '2026-12-04T21:05:11.000Z', etag: '"5f-abc"' };
    expect(await record(first, ['listed_mint:USDT'], headers)).toEqual({
      written: true,
      memory: 'new',
    });
    expect(await readSanctionsList(database.app)).toMatchObject({
      status: 'ok',
      list: { ...first, fetchedAt: expect.any(Number) as number },
      download: headers,
    });
  });

  it('stays quiet when the same list comes back with the same warning', async () => {
    expect(await record({ ...first, fetchedAt: T0 + 1000 }, ['listed_mint:USDT'])).toEqual({
      written: true,
      memory: 'repeat',
    });
  });

  it('raises a second listed mint on the same list as new, though the name is the same', async () => {
    const both = ['listed_mint:USDC+USDT'];
    expect(await record({ ...first, fetchedAt: T0 + 2000 }, both)).toMatchObject({ memory: 'new' });
    expect(await record({ ...first, fetchedAt: T0 + 3000 }, both)).toMatchObject({
      memory: 'repeat',
    });
  });

  it('reminds once a week while the same warning stands on the same list', async () => {
    const both = ['listed_mint:USDC+USDT'];
    await ageAlert(6);
    expect(await record({ ...first, fetchedAt: T0 + 4000 }, both)).toMatchObject({
      memory: 'repeat',
    });
    await ageAlert(1);
    expect(await record({ ...first, fetchedAt: T0 + 5000 }, both)).toMatchObject({
      memory: 'reminder',
    });
  });

  it('starts afresh whenever the content changes: keys_removed twice in a row is new twice', async () => {
    const fewer = list('2026-12-05', T0 + DAY, [A]);
    expect(await record(fewer, ['keys_removed:1'])).toMatchObject({ memory: 'new' });
    const fewerStill = list('2026-12-06', T0 + 2 * DAY, []);
    expect(await record(fewerStill, ['keys_removed:1'])).toMatchObject({ memory: 'new' });
  });

  it('clears the memory after a clean run, so a returning warning is new', async () => {
    const same = list('2026-12-06', T0 + 3 * DAY, []);
    expect(await record(same, [])).toMatchObject({ memory: 'clear' });
    expect(await record({ ...same, fetchedAt: T0 + 4 * DAY }, ['keys_differ'])).toMatchObject({
      memory: 'new',
    });
  });

  it('refuses a warning that is not a name with short details', async () => {
    const same = list('2026-12-06', T0 + 5 * DAY, []);
    for (const warnings of [['Keys_Differ'], ['keys differ'], ['listed_mint:'], ['a:b:c:d']]) {
      await expectDbError(record(same, warnings), 'invalid_input');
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

describe('recordSanctionsList: order and atomicity', () => {
  const stored = list('2026-12-06', T0 + 10 * DAY, [C]);

  it('never replaces a newer publication with an older one, fetched later or not', async () => {
    await record(stored);
    const older = list('2026-12-05', T0 + 11 * DAY, [B, C]);
    expect(await record(older)).toEqual({ written: false });
    expect(await storedPublication()).toBe('2026-12-06');
  });

  it("stamps the fetch time from the database's clock, so a fast server clock changes nothing", async () => {
    const before = await dbNow(database);
    const aheadByAYear = { ...stored, fetchedAt: Date.now() + 365 * DAY };
    expect(await record(aheadByAYear)).toMatchObject({ written: true });
    const after = await dbNow(database);
    const kept = await readSanctionsList(database.app);
    expectBetween(kept.status === 'ok' ? new Date(kept.list.fetchedAt) : null, before, after);
    // The next run, from a server with a sane clock, still confirms the same publication.
    expect(await record({ ...stored, fetchedAt: T0 })).toMatchObject({ written: true });
  });

  it('replaces a damaged row whatever date it claims', async () => {
    await database.asOwner(
      (sql) => sql`update voxsol.sanctions_list set published_on = '2099-01-01'`,
    );
    expect((await readSanctionsList(database.app)).status).toBe('damaged');
    expect(await record(list('2026-12-07', T0 + 13 * DAY, [C]), ['keys_differ'])).toEqual({
      written: true,
      memory: 'new',
    });
    expect(await storedPublication()).toBe('2026-12-07');
  });

  it('stores the list and its warnings together, or neither', async () => {
    await database.asOwner(
      (sql) =>
        sql`revoke execute on function voxsol.note_sanctions_warnings(text, boolean) from voxsol_app`,
    );
    try {
      const newer = list('2026-12-08', T0 + 14 * DAY, [B, C]);
      await expectDbError(record(newer, ['keys_differ']), 'permission_denied');
      expect(await storedPublication()).toBe('2026-12-07');
    } finally {
      await database.asOwner(
        (sql) =>
          sql`grant execute on function voxsol.note_sanctions_warnings(text, boolean) to voxsol_app`,
      );
    }
  });
});

describe('expireAllOverdueProposals', () => {
  it("expires every user's overdue pending proposals, and only those", async () => {
    const [alice, bob] = [await newUser(database.app), await newUser(database.app)];
    const aliceOld = await createProposal(database.app, alice.id, swapProposal());
    const bobOld = await createProposal(database.app, bob.id, swapProposal());
    const bobFresh = await createProposal(database.app, bob.id, swapProposal());
    await ageProposal(database, aliceOld.id, 11);
    await ageProposal(database, bobOld.id, 11);
    expect(await expireAllOverdueProposals(database.app)).toBe(2);
    expect((await getProposal(database.app, alice.id, aliceOld.id))?.status).toBe('expired');
    expect((await getProposal(database.app, bob.id, bobOld.id))?.status).toBe('expired');
    expect((await getProposal(database.app, bob.id, bobFresh.id))?.status).toBe('pending');
  });

  it('finds nothing left to do when run again at once', async () => {
    expect(await expireAllOverdueProposals(database.app)).toBe(0);
  });

  it('writes each expiry’s outcome entry in its user’s audit chain, with the expiry', async () => {
    const user = await newUser(database.app);
    const old = await createProposal(database.app, user.id, swapProposal());
    await ageProposal(database, old.id, 11);
    expect(await expireAllOverdueProposals(database.app)).toBe(1);
    const entries = await database.app<{ kind: string; proposal_id: string; data: unknown }[]>`
      select kind, proposal_id, data from voxsol.audit_log where user_id = ${user.id} order by seq
    `;
    expect(entries.map((row) => [row.kind, row.proposal_id, row.data])).toEqual([
      ['outcome', old.id, { status: 'expired', slot: null, code: null }],
    ]);
    expect((await verifyAuditChain(database.app, user.id)).ok).toBe(true);
  });

  it('expires at most its limit a run, the longest overdue first', async () => {
    const user = await newUser(database.app);
    const older = await createProposal(database.app, user.id, swapProposal());
    const newer = await createProposal(database.app, user.id, swapProposal());
    await ageProposal(database, older.id, 13);
    await ageProposal(database, newer.id, 11);
    expect(await database.app.begin((tx) => expireOverdueIn(tx, null, 1))).toBe(1);
    expect((await getProposal(database.app, user.id, older.id))?.status).toBe('expired');
    expect((await getProposal(database.app, user.id, newer.id))?.status).toBe('pending');
    expect(await expireAllOverdueProposals(database.app)).toBe(1);
  });
});
