import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NewAuditEntry } from '../src/audit/audit-entry.ts';
import { auditHash, GENESIS_HASH } from '../src/audit/audit-hash.ts';
import { appendAudit, verifyAuditChain } from '../src/audit/audit-log.ts';
import { toDbError } from '../src/errors.ts';
import type { NewLedgerEntry } from '../src/ledger/ledger-input.ts';
import { recordLedgerEntry } from '../src/ledger/ledger.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { getUser } from '../src/users/users.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  minutesAfter,
  newUser,
  signature,
  SOL_MINT,
  swapProposal,
  T0,
  USDC_MINT,
} from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

/** The five things the plan's audit log records, for one swap. */
function swapTrail(proposalId: string): NewAuditEntry[] {
  return [
    {
      kind: 'transcript',
      proposalId,
      data: { sha256: 'ab'.repeat(32), language: 'hi', source: 'voice' },
    },
    { kind: 'intent', proposalId, data: { source: 'voice', intent: swapProposal().intent } },
    {
      kind: 'simulation',
      proposalId,
      data: {
        changes: [
          { mint: SOL_MINT, delta: '-500000000' },
          { mint: USDC_MINT, delta: '71185000' },
        ],
        feeLamports: '5000',
      },
    },
    {
      kind: 'approval',
      proposalId,
      data: {
        method: 'passkey',
        inputMint: SOL_MINT,
        inputAmount: '500000000',
        outputMint: USDC_MINT,
        minOutputAmount: '60000000',
        recipientAddress: null,
        maxFeeLamports: '100000',
      },
    },
    { kind: 'signature', proposalId, data: { signature: signature('swap') } },
    { kind: 'outcome', proposalId, data: { status: 'finalized', slot: '312345678', code: null } },
  ];
}

async function userWithTrail(): Promise<string> {
  const user = await newUser(database.app);
  const proposal = await createProposal(database.app, user.id, swapProposal(), T0);
  for (const [i, entry] of swapTrail(proposal.id).entries()) {
    await appendAudit(database.app, user.id, entry, minutesAfter(T0, i));
  }
  return user.id;
}

/** Changes stored rows as an attacker with the owner's password would: triggers off, then back on. */
async function tamper(
  change: (sql: Parameters<Parameters<TestDatabase['asOwner']>[0]>[0]) => Promise<unknown>,
) {
  await database.asOwner(async (sql) => {
    await sql`alter table voxsol.audit_log disable trigger user`;
    await change(sql);
    await sql`alter table voxsol.audit_log enable trigger user`;
  });
}

describe('appendAudit', () => {
  it('chains each row to the one before, from 32 zero bytes', async () => {
    const userId = await userWithTrail();
    const rows = await database.app<
      { seq: string; kind: string; prev_hash: Buffer; hash: Buffer }[]
    >`
      select seq, kind, prev_hash, hash from voxsol.audit_log where user_id = ${userId} order by seq
    `;
    expect(rows.map((row) => [row.seq, row.kind])).toEqual([
      ['1', 'transcript'],
      ['2', 'intent'],
      ['3', 'simulation'],
      ['4', 'approval'],
      ['5', 'signature'],
      ['6', 'outcome'],
    ]);
    expect(rows[0]?.prev_hash).toEqual(GENESIS_HASH);
    for (let i = 1; i < rows.length; i += 1) expect(rows[i]?.prev_hash).toEqual(rows[i - 1]?.hash);
    expect(await verifyAuditChain(database.app, userId)).toEqual({
      ok: true,
      length: 6,
      head: (rows[5]?.hash as Buffer).toString('hex'),
    });
  });

  it('keeps one chain per user', async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    const entry: NewAuditEntry = {
      kind: 'signature',
      proposalId: null,
      data: { signature: signature('x') },
    };
    expect((await appendAudit(database.app, a.id, entry, T0)).seq).toBe('1');
    expect((await appendAudit(database.app, b.id, entry, T0)).seq).toBe('1');
    expect((await appendAudit(database.app, a.id, entry, T0)).seq).toBe('2');
  });

  it('refuses fields outside the schema, so no token, transcript or audio gets in', async () => {
    const user = await newUser(database.app);
    const bad: unknown[] = [
      {
        kind: 'transcript',
        proposalId: null,
        data: { sha256: 'ab'.repeat(32), language: 'hi', source: 'voice', text: 'Mummy ko bhejo' },
      },
      {
        kind: 'signature',
        proposalId: null,
        data: { signature: signature('s'), accessToken: 'eyJhbGciOi' },
      },
      {
        kind: 'transcript',
        proposalId: null,
        data: { sha256: 'not a hash', language: 'hi', source: 'voice' },
      },
      { kind: 'audio', proposalId: null, data: {} },
      { kind: 'simulation', proposalId: null, data: { changes: [], feeLamports: 5000 } },
    ];
    for (const entry of bad)
      await expectDbError(appendAudit(database.app, user.id, entry as never, T0), 'invalid_input');
  });

  it("refuses to link another user's proposal", async () => {
    const [user, other] = [await newUser(database.app), await newUser(database.app)];
    const theirs = await createProposal(database.app, other.id, swapProposal(), T0);
    const entry: NewAuditEntry = {
      kind: 'signature',
      proposalId: theirs.id,
      data: { signature: signature('y') },
    };
    await expectDbError(appendAudit(database.app, user.id, entry, T0), 'proposal_not_found');
  });

  it('lands with the change it records in one transaction, or neither lands', async () => {
    const user = await newUser(database.app);
    const together = await database.app.begin(async (tx) => {
      const proposal = await createProposal(tx, user.id, swapProposal(), T0);
      const intent = { source: 'voice', intent: swapProposal().intent } as const;
      await appendAudit(tx, user.id, { kind: 'intent', proposalId: proposal.id, data: intent }, T0);
      return proposal.id;
    });
    expect(await verifyAuditChain(database.app, user.id)).toMatchObject({ ok: true, length: 1 });

    const failed = database.app.begin(async (tx) => {
      await createProposal(tx, user.id, swapProposal(), T0);
      const bad = { kind: 'signature', proposalId: together, data: { signature: 'nope' } };
      await appendAudit(tx, user.id, bad as never, T0);
    });
    await expectDbError(failed, 'invalid_input');
    const proposals = await database.app<{ n: string }[]>`
      select count(*) as n from voxsol.proposals where user_id = ${user.id}
    `;
    expect(proposals[0]?.n).toBe('1');
  });
});

describe('racing appends', () => {
  it('queue up and stay one unbroken chain when many requests for one user arrive at once', async () => {
    const user = await newUser(database.app);
    const second = database.connectApp();
    const third = database.connectApp();
    const clients = [database.app, second, third];
    const appends = Array.from({ length: 12 }, (_, i) =>
      appendAudit(
        clients[i % 3] ?? database.app,
        user.id,
        {
          kind: 'signature',
          proposalId: null,
          data: { signature: signature(`race-${String(i)}`) },
        },
        T0,
      ),
    );
    const results = await Promise.all(appends);
    expect(results.map((result) => result.seq).sort((a, b) => Number(a) - Number(b))).toEqual(
      Array.from({ length: 12 }, (_, i) => String(i + 1)),
    );
    expect(await verifyAuditChain(database.app, user.id)).toMatchObject({ ok: true, length: 12 });
  });

  it('can not fork: a row computed against a stale head is refused by the database', async () => {
    const user = await newUser(database.app);
    const data = { signature: signature('fork') };
    await appendAudit(database.app, user.id, { kind: 'signature', proposalId: null, data }, T0);
    await appendAudit(database.app, user.id, { kind: 'signature', proposalId: null, data }, T0);
    // A second request that read the chain before row 2 landed, and so links row 2 to row 1 again.
    const [first] =
      await database.app`select hash from voxsol.audit_log where user_id = ${user.id} and seq = 1`;
    const prevHash = first?.hash as Buffer;
    const link = {
      userId: user.id,
      seq: '2',
      kind: 'signature',
      proposalId: null,
      createdAt: T0,
      data,
      prevHash,
    };
    const stale = database.app`
      insert into voxsol.audit_log (user_id, seq, kind, proposal_id, data, created_at, prev_hash, hash)
      values (${user.id}, 2, 'signature', null, ${database.app.json(data)}, ${T0}, ${prevHash}, ${auditHash(link)})
    `;
    expect(
      await stale.then(
        () => 'succeeded',
        (error: unknown) => toDbError(error).code,
      ),
    ).toBe('audit_chain_conflict');
    const skipping = database.app`
      insert into voxsol.audit_log (user_id, seq, kind, proposal_id, data, created_at, prev_hash, hash)
      values (${user.id}, 4, 'signature', null, ${database.app.json(data)}, ${T0}, ${prevHash}, ${auditHash(link)})
    `;
    expect(
      await skipping.then(
        () => 'succeeded',
        (error: unknown) => toDbError(error).code,
      ),
    ).toBe('audit_chain_conflict');
  });
});

describe('verifyAuditChain', () => {
  it('reports the first row whose contents were changed', async () => {
    const userId = await userWithTrail();
    await tamper(
      (sql) => sql`
      update voxsol.audit_log set data = jsonb_set(data, '{inputAmount}', '"1"')
      where user_id = ${userId} and seq = 4
    `,
    );
    expect(await verifyAuditChain(database.app, userId)).toEqual({
      ok: false,
      length: 3,
      brokenAt: '4',
      reason: 'hash',
    });
  });

  it('reports a rewritten row whose hash was recomputed too, at the next row, which no longer links', async () => {
    const userId = await userWithTrail();
    const [row] = await database.app`
      select seq, kind, proposal_id, created_at, prev_hash from voxsol.audit_log
      where user_id = ${userId} and seq = 2
    `;
    const forged = { source: 'voice', intent: { type: 'get_portfolio' } } as const;
    const hash = auditHash({
      userId,
      seq: '2',
      kind: String(row?.kind),
      proposalId: String(row?.proposal_id),
      createdAt: row?.created_at as Date,
      data: forged,
      prevHash: row?.prev_hash as Buffer,
    });
    await tamper(
      (sql) => sql`
        update voxsol.audit_log set data = ${sql.json(forged)}, hash = ${hash}
        where user_id = ${userId} and seq = 2
      `,
    );
    expect(await verifyAuditChain(database.app, userId)).toEqual({
      ok: false,
      length: 2,
      brokenAt: '3',
      reason: 'link',
    });
  });

  it('reports a deleted row as a gap, and a row moved from another chain', async () => {
    const userId = await userWithTrail();
    await tamper((sql) => sql`delete from voxsol.audit_log where user_id = ${userId} and seq = 3`);
    expect(await verifyAuditChain(database.app, userId)).toEqual({
      ok: false,
      length: 2,
      brokenAt: '4',
      reason: 'sequence',
    });

    const victim = await userWithTrail();
    const donor = await userWithTrail();
    // The donor's last row moved into the victim's chain and relinked to it:
    // the link checks out, but the user's ID is inside the hash.
    await tamper(async (sql) => {
      await sql`delete from voxsol.audit_log where user_id = ${victim} and seq = 6`;
      await sql`
        update voxsol.audit_log
        set user_id = ${victim}, proposal_id = null,
          prev_hash = (select hash from voxsol.audit_log where user_id = ${victim} and seq = 5)
        where user_id = ${donor} and seq = 6
      `;
    });
    expect(await verifyAuditChain(database.app, victim)).toEqual({
      ok: false,
      length: 5,
      brokenAt: '6',
      reason: 'hash',
    });
  });

  it('reports an empty chain as whole, with no head', async () => {
    const user = await newUser(database.app);
    expect(await verifyAuditChain(database.app, user.id)).toEqual({
      ok: true,
      length: 0,
      head: null,
    });
  });
});

function receivedUsdc(label: string): NewLedgerEntry {
  return {
    signature: signature(label),
    kind: 'receive',
    proposalId: null,
    status: 'finalized',
    finalizedSlot: '1',
    feeLamports: null,
    valuation: null,
    movements: [{ direction: 'in', mint: USDC_MINT, amount: '1', usdPrice: null, fiatValue: null }],
  };
}

describe('erasing a user, as the README describes', () => {
  it("removes every row of theirs and leaves everyone else's chain whole", async () => {
    const leaving = await userWithTrail();
    const staying = await userWithTrail();
    await recordLedgerEntry(database.app, leaving, receivedUsdc('erase'), T0);
    await database.asOwner(async (sql) => {
      await sql`alter table voxsol.audit_log disable trigger audit_log_never_change`;
      await sql`alter table voxsol.ledger_movements disable trigger ledger_movements_never_change`;
      await sql`delete from voxsol.audit_log where user_id = ${leaving}`;
      await sql`delete from voxsol.ledger_movements where user_id = ${leaving}`;
      await sql`delete from voxsol.ledger_entries where user_id = ${leaving}`;
      await sql`delete from voxsol.proposals where user_id = ${leaving}`;
      await sql`delete from voxsol.contacts where user_id = ${leaving}`;
      await sql`delete from voxsol.invite_redemptions where user_id = ${leaving}`;
      await sql`delete from voxsol.users where id = ${leaving}`;
      await sql`alter table voxsol.audit_log enable trigger audit_log_never_change`;
      await sql`alter table voxsol.ledger_movements enable trigger ledger_movements_never_change`;
    });
    expect(await getUser(database.app, leaving)).toBeNull();
    expect(await verifyAuditChain(database.app, staying)).toMatchObject({ ok: true, length: 6 });
  });
});
