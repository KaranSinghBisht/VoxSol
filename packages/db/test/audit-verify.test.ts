import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditHash } from '../src/audit/audit-hash.ts';
import { appendAudit, appendTranscript, verifyAuditChain } from '../src/audit/audit-log.ts';
import { canonicalJson } from '../src/audit/canonical-json.ts';
import { toDbError } from '../src/errors.ts';
import type { JsonValue } from '../src/json.ts';
import { recordLedgerEntry } from '../src/ledger/ledger.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { eraseUser } from '../src/users/erase.ts';
import { getUser } from '../src/users/users.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  newContact,
  newUser,
  signature,
  swapProposal,
  USDC_MINT,
} from './support/fixtures.ts';
import { swapTrail } from './support/trail.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

type Owner = Parameters<Parameters<TestDatabase['asOwner']>[0]>[0];

async function userWithTrail(): Promise<string> {
  const user = await newUser(database.app);
  const proposal = await createProposal(database.app, user.id, swapProposal());
  for (const entry of swapTrail(proposal.id)) await appendAudit(database.app, user.id, entry);
  return user.id;
}

/** Changes stored rows as an attacker with the owner's password would: triggers off, then back on. */
async function tamper(change: (sql: Owner) => Promise<unknown>): Promise<void> {
  await database.asOwner(async (sql) => {
    await sql`alter table voxsol.audit_log disable trigger user`;
    await change(sql);
    await sql`alter table voxsol.audit_log enable trigger user`;
  });
}

describe("the database's canonical JSON and this package's agree", () => {
  const values: JsonValue[] = [
    { b: [3, { z: null, a: true }], a: 'x', A: 1, _9: false },
    { text: 'a"b\\c\n\r\t\b\f\u0001\u001f\u007f é 😀    मम्मी 𝒳' },
    { nested: [[[]], {}, '', 0, -7, 9007199254740991] },
    { empty: {} },
  ];

  it.each(values)('for %j', async (value) => {
    const rows = await database.asOwner(
      (sql) => sql<{ text: string }[]>`select voxsol.canonical_json(${sql.json(value)}) as text`,
    );
    expect(rows[0]?.text).toBe(canonicalJson(value));
  });

  it('and so the hash the database writes is the one this package recomputes', async () => {
    const user = await newUser(database.app);
    const said = {
      proposalId: null,
      text: 'ढाई SOL "बेचो"',
      language: 'hi',
      source: 'voice',
    } as const;
    await appendTranscript(database.app, user.id, said);
    const [row] = await database.app<
      {
        seq: string;
        kind: string;
        created_at: Date;
        data: { hmac: string };
        prev_hash: Buffer;
        hash: Buffer;
      }[]
    >`select * from voxsol.audit_log where user_id = ${user.id}`;
    if (row === undefined) throw new Error('no row');
    const link = {
      userId: user.id,
      seq: row.seq,
      kind: row.kind,
      proposalId: null,
      createdAt: row.created_at,
      data: row.data,
      prevHash: row.prev_hash,
    };
    expect(auditHash(link).equals(row.hash)).toBe(true);
  });
});

describe('verifyAuditChain', () => {
  it('reports the first row whose contents were changed', async () => {
    const userId = await userWithTrail();
    await tamper(
      (sql) => sql`
        update voxsol.audit_log set data = jsonb_set(data, '{inputAmount}', '"1"')
        where user_id = ${userId} and seq = 3
      `,
    );
    const report = await verifyAuditChain(database.app, userId);
    expect(report).toEqual({ ok: false, length: 2, brokenAt: '3', reason: 'hash' });
  });

  it('reports a rewritten row whose hash was recomputed too, at the next row', async () => {
    const userId = await userWithTrail();
    const [row] = await database.app<
      { kind: string; proposal_id: string; created_at: Date; prev_hash: Buffer }[]
    >`
      select kind, proposal_id, created_at, prev_hash from voxsol.audit_log
      where user_id = ${userId} and seq = 2
    `;
    if (row === undefined) throw new Error('no row');
    const forged = { changes: [], feeLamports: '0' };
    const hash = auditHash({
      userId,
      seq: '2',
      kind: row.kind,
      proposalId: row.proposal_id,
      createdAt: row.created_at,
      data: forged,
      prevHash: row.prev_hash,
    });
    await tamper(
      (sql) => sql`
        update voxsol.audit_log set data = ${sql.json(forged)}, hash = ${hash}
        where user_id = ${userId} and seq = 2
      `,
    );
    const report = await verifyAuditChain(database.app, userId);
    expect(report).toEqual({ ok: false, length: 2, brokenAt: '3', reason: 'link' });
  });

  it('reports a deleted row as a gap', async () => {
    const userId = await userWithTrail();
    await tamper((sql) => sql`delete from voxsol.audit_log where user_id = ${userId} and seq = 3`);
    const report = await verifyAuditChain(database.app, userId);
    expect(report).toEqual({ ok: false, length: 2, brokenAt: '4', reason: 'sequence' });
  });

  it("reports a row moved from another user's chain, because the user's ID is hashed", async () => {
    const victim = await userWithTrail();
    const donor = await userWithTrail();
    await tamper(async (sql) => {
      await sql`delete from voxsol.audit_log where user_id = ${victim} and seq = 5`;
      await sql`
        update voxsol.audit_log
        set user_id = ${victim}, proposal_id = null,
          prev_hash = (select hash from voxsol.audit_log where user_id = ${victim} and seq = 4)
        where user_id = ${donor} and seq = 5
      `;
    });
    const report = await verifyAuditChain(database.app, victim);
    expect(report).toEqual({ ok: false, length: 4, brokenAt: '5', reason: 'hash' });
  });

  it('reports an empty chain as whole, with no head', async () => {
    const user = await newUser(database.app);
    const report = await verifyAuditChain(database.app, user.id);
    expect(report).toEqual({ ok: true, length: 0, head: null });
  });
});

describe('eraseUser', () => {
  it("removes every row of one user and leaves everyone else's chain whole", async () => {
    const leaving = await userWithTrail();
    const staying = await userWithTrail();
    const user = await getUser(database.app, leaving);
    if (user === null) throw new Error('no user');
    await newContact(database.app, user, 'Mom');
    await appendTranscript(database.app, leaving, {
      proposalId: null,
      text: 'Mom ko bhejo',
      language: 'hi',
      source: 'voice',
    });
    await recordLedgerEntry(database.app, leaving, {
      signature: signature('erase'),
      kind: 'receive',
      proposalId: null,
      status: 'finalized',
      finalizedSlot: '1',
      feeLamports: null,
      valuation: null,
      movements: [
        { direction: 'in', mint: USDC_MINT, amount: '1', usdPrice: null, fiatValue: null },
      ],
    });
    await database.asOwner((sql) => eraseUser(sql, leaving));
    expect(await getUser(database.app, leaving)).toBeNull();
    const keys =
      await database.app`select 1 from voxsol.transcript_keys where user_id = ${leaving}`;
    expect(keys).toHaveLength(0);
    expect(await verifyAuditChain(database.app, staying)).toMatchObject({ ok: true, length: 5 });
  });

  it("is the owner's alone, and leaves the immutability triggers on afterwards", async () => {
    const userId = await userWithTrail();
    await expectDbError(eraseUser(database.app, userId), 'permission_denied');
    const deleted = await database
      .asOwner((sql) => sql`delete from voxsol.audit_log where user_id = ${userId}`)
      .then(
        () => 'succeeded',
        (error: unknown) => toDbError(error).code,
      );
    expect(deleted).toBe('immutable');
  });
});
