import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NewAuditEntry } from '../src/audit/audit-entry.ts';
import { GENESIS_HASH } from '../src/audit/audit-hash.ts';
import { appendAudit, appendTranscript, verifyAuditChain } from '../src/audit/audit-log.ts';
import { toDbError } from '../src/errors.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, newUser, signature, swapProposal } from './support/fixtures.ts';
import { swapTrail } from './support/trail.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('appendAudit', () => {
  it('chains each row to the one before, from 32 zero bytes, and returns the new head', async () => {
    const user = await newUser(database.app);
    const proposal = await createProposal(database.app, user.id, swapProposal());
    const heads = [];
    for (const entry of swapTrail(proposal.id)) {
      heads.push((await appendAudit(database.app, user.id, entry)).head);
    }
    const rows = await database.app<
      { seq: string; kind: string; prev_hash: Buffer; hash: Buffer }[]
    >`
      select seq, kind, prev_hash, hash from voxsol.audit_log where user_id = ${user.id} order by seq
    `;
    expect(rows.map((row) => [row.seq, row.kind])).toEqual([
      ['1', 'intent'],
      ['2', 'simulation'],
      ['3', 'approval'],
      ['4', 'signature'],
      ['5', 'outcome'],
    ]);
    expect(rows[0]?.prev_hash).toEqual(GENESIS_HASH);
    for (let i = 1; i < rows.length; i += 1) expect(rows[i]?.prev_hash).toEqual(rows[i - 1]?.hash);
    expect(heads).toEqual(rows.map((row) => row.hash.toString('hex')));
    const report = await verifyAuditChain(database.app, user.id);
    expect(report).toEqual({ ok: true, length: 5, head: heads[4] });
  });

  it('keeps one chain per user', async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    const entry: NewAuditEntry = {
      kind: 'signature',
      proposalId: null,
      data: { signature: signature('x') },
    };
    expect((await appendAudit(database.app, a.id, entry)).seq).toBe('1');
    expect((await appendAudit(database.app, b.id, entry)).seq).toBe('1');
    expect((await appendAudit(database.app, a.id, entry)).seq).toBe('2');
  });

  it('refuses fields outside the schema, a transcript, and anything not in the lists', async () => {
    const user = await newUser(database.app);
    const transcript = { hmac: 'ab'.repeat(32), language: 'hi', source: 'voice' };
    const bad: unknown[] = [
      { kind: 'transcript', proposalId: null, data: transcript },
      {
        kind: 'signature',
        proposalId: null,
        data: { signature: signature('s'), token: 'eyJhbGciOi' },
      },
      { kind: 'audio', proposalId: null, data: {} },
      { kind: 'simulation', proposalId: null, data: { changes: [], feeLamports: 5000 } },
    ];
    for (const entry of bad) {
      await expectDbError(appendAudit(database.app, user.id, entry as never), 'invalid_input');
    }
  });

  it("refuses to link another user's proposal", async () => {
    const [user, other] = [await newUser(database.app), await newUser(database.app)];
    const theirs = await createProposal(database.app, other.id, swapProposal());
    const entry: NewAuditEntry = {
      kind: 'signature',
      proposalId: theirs.id,
      data: { signature: signature('y') },
    };
    await expectDbError(appendAudit(database.app, user.id, entry), 'proposal_not_found');
  });

  it('lands with the change it records in one transaction, or neither lands', async () => {
    const user = await newUser(database.app);
    const together = await database.app.begin(async (tx) => {
      const proposal = await createProposal(tx, user.id, swapProposal());
      const intent = { source: 'voice', intent: swapProposal().intent } as const;
      await appendAudit(tx, user.id, { kind: 'intent', proposalId: proposal.id, data: intent });
      return proposal.id;
    });
    expect(await verifyAuditChain(database.app, user.id)).toMatchObject({ ok: true, length: 1 });
    const failed = database.app.begin(async (tx) => {
      await createProposal(tx, user.id, swapProposal());
      const bad = { kind: 'signature', proposalId: together, data: { signature: 'nope' } };
      await appendAudit(tx, user.id, bad as never);
    });
    await expectDbError(failed, 'invalid_input');
    const proposals = await database.app<{ n: string }[]>`
      select count(*) as n from voxsol.proposals where user_id = ${user.id}
    `;
    expect(proposals[0]?.n).toBe('1');
  });
});

describe('the database writes the chain fields', () => {
  it('lets the app supply no sequence number, link, time or hash', async () => {
    const user = await newUser(database.app);
    const forged = (): Promise<unknown> => database.app`
      insert into voxsol.audit_log (user_id, kind, data, seq, prev_hash, hash)
      values (${user.id}, 'signature', '{}', 7, ${GENESIS_HASH}, ${GENESIS_HASH})
    `;
    expect(await outcome(forged)).toBe('permission_denied');
  });

  it("overwrites even the owner's values with the right ones", async () => {
    const user = await newUser(database.app);
    await database.asOwner(
      (sql) => sql`
        insert into voxsol.audit_log (user_id, kind, data, seq, prev_hash, hash, created_at)
        values (${user.id}, 'signature', ${sql.json({ signature: signature('o') })}, 7,
          ${Buffer.alloc(32, 9)}, ${Buffer.alloc(32, 9)}, '2000-01-01')
      `,
    );
    expect(await verifyAuditChain(database.app, user.id)).toMatchObject({ ok: true, length: 1 });
  });
});

describe('appendTranscript', () => {
  it("stores only an HMAC of the text under the user's own key", async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    const said = {
      proposalId: null,
      text: 'Mummy ko 200 rupaye bhejo',
      language: 'hi',
      source: 'voice',
    } as const;
    await appendTranscript(database.app, a.id, said);
    await appendTranscript(database.app, b.id, said);
    const rows = await database.asOwner(
      (sql) => sql<{ user_id: string; data: { hmac: string }; key: Buffer }[]>`
        select l.user_id, l.data, k.key from voxsol.audit_log l
        join voxsol.transcript_keys k using (user_id)
        where l.user_id in (${a.id}, ${b.id}) and l.kind = 'transcript'
      `,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const expected = createHmac('sha256', row.key).update(said.text, 'utf8').digest('hex');
      expect(row.data.hmac).toBe(expected);
      expect(JSON.stringify(row.data)).not.toContain('Mummy');
    }
    expect(rows[0]?.data.hmac).not.toBe(rows[1]?.data.hmac);
    expect(await verifyAuditChain(database.app, a.id)).toMatchObject({ ok: true, length: 1 });
  });

  it('refuses an empty or oversized transcript', async () => {
    const user = await newUser(database.app);
    for (const text of ['', 'x'.repeat(10_001)]) {
      const call = appendTranscript(database.app, user.id, {
        proposalId: null,
        text,
        language: 'en',
        source: 'chat',
      });
      await expectDbError(call, 'invalid_input');
    }
  });
});
