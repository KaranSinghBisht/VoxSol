import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { appendAudit, verifyAuditChain } from '../src/audit/audit-log.ts';
import { AUDIT_KINDS, type AuditKind, type NewAuditEntry } from '../src/audit/audit-entry.ts';
import { toDbError } from '../src/errors.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, newUser, signature } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

const FIRST_USE: NewAuditEntry = {
  kind: 'first_use',
  proposalId: null,
  data: {
    decision: 'stored',
    wallet: address('audit:wallet'),
    termsVersion: '2026-12-02',
    privacyVersion: '2026-12-02',
    signedAt: '2026-12-07T10:00:00.000Z',
    signature: signature('audit:first-use'),
    screening: 'cannot_say',
    screeningNote: 'list_unavailable',
  },
};

const CONTACT_CHANGE: NewAuditEntry = {
  kind: 'contact_change',
  proposalId: null,
  data: {
    decision: 'stored',
    changeNumber: '1',
    action: 'add',
    address: address('audit:contact'),
    bookHash: 'c'.repeat(64),
    signedAt: '2026-12-07T10:00:00.000Z',
    signature: signature('audit:change'),
    screening: 'clear',
    screeningNote: '2026-12-05',
  },
};

async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('account entries in the audit chain', () => {
  it('chains a first-use entry and an address book change, and the chain verifies', async () => {
    const user = await newUser(database.app);
    const first = await appendAudit(database.app, user.id, FIRST_USE);
    const second = await appendAudit(database.app, user.id, CONTACT_CHANGE);
    expect([first.seq, second.seq]).toEqual(['1', '2']);
    expect(await verifyAuditChain(database.app, user.id)).toEqual({
      ok: true,
      length: 2,
      head: second.head,
    });
  });

  it('refuses an account entry about a proposal, an extra field, or a number as a number', async () => {
    const user = await newUser(database.app);
    const bad = [
      { ...FIRST_USE, proposalId: '0b6c4c1e-8a59-4a8e-9e43-7d1b2f0c9a11' },
      { ...FIRST_USE, data: { ...FIRST_USE.data, name: 'Mom' } },
      { ...CONTACT_CHANGE, data: { ...CONTACT_CHANGE.data, changeNumber: 1 } },
      { ...CONTACT_CHANGE, data: { ...CONTACT_CHANGE.data, screening: 'maybe' } },
    ] as unknown as NewAuditEntry[];
    for (const entry of bad) {
      expect(await outcome(() => appendAudit(database.app, user.id, entry))).toBe('invalid_input');
    }
  });

  it('takes exactly AUDIT_KINDS: the check in the database, the list and the union agree', async () => {
    const user = await newUser(database.app);
    const other = () =>
      database.app`insert into voxsol.audit_log (user_id, kind, data) values (${user.id}, 'login', '{}')`;
    expect(await outcome(other)).toBe('invalid_input');
    const rows = await database.asOwner(
      (sql) => sql<{ definition: string }[]>`
        select pg_get_constraintdef(oid) as definition from pg_constraint
        where conname = 'audit_log_kind_check'
      `,
    );
    const listed = [...(rows[0]?.definition ?? '').matchAll(/'([a-z_]+)'::text/g)].map(
      (match) => match[1],
    );
    expect([...listed].sort()).toEqual([...AUDIT_KINDS].sort());
    expectTypeOf<(typeof AUDIT_KINDS)[number]>().toEqualTypeOf<AuditKind>();
  });
});
