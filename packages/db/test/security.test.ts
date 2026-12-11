import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendAudit } from '../src/audit/audit-log.ts';
import { toDbError } from '../src/errors.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, newUser, signature, swapProposal } from './support/fixtures.ts';

const API_ROLES = ['anon', 'authenticated', 'service_role'] as const;

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function tables(): Promise<string[]> {
  return database.asOwner(async (sql) => {
    const rows = await sql`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'voxsol' and c.relkind = 'r' order by c.relname
    `;
    return rows.map((row) => String(row.relname));
  });
}

/** Runs raw SQL and returns the DbError code it fails with, or 'succeeded'. */
async function failureOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return toDbError(error).code;
  }
  return 'succeeded';
}

describe("the tables are out of reach of Supabase's public API", () => {
  it('has row level security on every table, and policies only for the app role', async () => {
    const rows = await database.asOwner(
      (sql) => sql<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
        select c.relname, c.relrowsecurity, c.relforcerowsecurity
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'voxsol' and c.relkind = 'r'
        order by c.relname
      `,
    );
    expect(rows).toHaveLength(27);
    for (const row of rows) expect([row.relname, row.relrowsecurity]).toEqual([row.relname, true]);
    const policies = await database.asOwner(
      (sql) => sql<
        { tablename: string; roles: string[]; cmd: string; permissive: string; qual: string }[]
      >`
        select tablename, roles, cmd, permissive, qual from pg_policies
        where schemaname = 'voxsol' order by tablename
      `,
    );
    // The app never reaches these two: no grant, so no policy either.
    const ownerOnly = ['issued_counts', 'schema_migrations'];
    const withPolicy = rows.map((row) => row.relname).filter((name) => !ownerOnly.includes(name));
    expect(policies.map((policy) => policy.tablename)).toEqual(withPolicy);
    for (const policy of policies) {
      expect([policy.roles, policy.cmd, policy.permissive]).toEqual([
        ['voxsol_app'],
        'ALL',
        'PERMISSIVE',
      ]);
    }
  });

  it.each(API_ROLES)('gives %s no use of the schema and no privilege in it', async (role) => {
    const names = (await tables()).map((table) => `voxsol.${table}`);
    const found = await database.asOwner(async (sql) => {
      const schema = await sql<{ usage: boolean }[]>`
        select has_schema_privilege(${role}, 'voxsol', 'usage') as usage
      `;
      const onTables = await sql`
        select t from unnest(${names}::text[]) t,
          unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
        where has_table_privilege(${role}, t, p)
      `;
      const onFunctions = await sql`
        select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'voxsol' and has_function_privilege(${role}, p.oid, 'execute')
      `;
      return { usage: schema[0]?.usage, tables: onTables.length, functions: onFunctions.length };
    });
    expect(found).toEqual({ usage: false, tables: 0, functions: 0 });
  });

  it('still shows anon no rows if a grant ever leaks, because no policy lets it', async () => {
    const user = await newUser(database.app);
    await createProposal(database.app, user.id, swapProposal());
    const counted = await database.asOwner(async (sql) => {
      await sql`grant usage on schema voxsol to anon`;
      await sql`grant select on all tables in schema voxsol to anon`;
      await sql`set local role anon`;
      const users = await sql<{ n: string }[]>`select count(*) as n from voxsol.users`;
      const proposals = await sql<{ n: string }[]>`select count(*) as n from voxsol.proposals`;
      await sql`set local role postgres`;
      await sql`revoke all on all tables in schema voxsol from anon`;
      await sql`revoke all on schema voxsol from anon`;
      return [users[0]?.n, proposals[0]?.n];
    });
    expect(counted).toEqual(['0', '0']);
  });
});

describe('the app role', () => {
  it('is the role every test query runs as', async () => {
    const rows = await database.app`select current_user as role`;
    expect(rows[0]?.role).toBe('voxsol_app');
  });

  it('has no login until a password is set by hand, and no power beyond its grants', async () => {
    const rows = await database.asOwner(
      (sql) => sql`
        select rolsuper, rolcanlogin, rolcreaterole, rolcreatedb, rolbypassrls, rolinherit
        from pg_roles where rolname = 'voxsol_app'
      `,
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolcanlogin: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
      rolinherit: false,
    });
  });

  it('can delete or truncate nothing', async () => {
    for (const table of await tables()) {
      const name = database.app(`voxsol.${table}`);
      expect(await failureOf(() => database.app`delete from ${name}`)).toBe('permission_denied');
      expect(await failureOf(() => database.app`truncate ${name}`)).toBe('permission_denied');
    }
  });

  it('meets, on every append-only table, triggers refusing update, delete and truncate', async () => {
    const guarded = await database.asOwner(
      (sql) => sql<{ relname: string; row_guard: boolean; truncate_guard: boolean }[]>`
        select c.relname,
          bool_or((t.tgtype & 1) <> 0 and (t.tgtype & 8) <> 0 and (t.tgtype & 16) <> 0) as row_guard,
          bool_or((t.tgtype & 1) = 0 and (t.tgtype & 32) <> 0) as truncate_guard
        from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where t.tgfoid = 'voxsol.refuse_change'::regproc
        group by c.relname order by c.relname
      `,
    );
    expect(guarded.map((row) => [row.relname, row.row_guard, row.truncate_guard])).toEqual([
      ['audit_log', true, true],
      ['contact_changes', true, true],
      ['first_use_statements', true, true],
      ['issued_transactions', true, true],
      ['ledger_movements', true, true],
      // Settled once through settle_spend, so only deletes and truncates meet
      // refuse_change; its own trigger (spend_calls_check) guards updates.
      ['spend_calls', false, true],
    ]);
    const movements = (): Promise<unknown> =>
      database.asOwner((sql) => sql`truncate voxsol.ledger_movements`);
    expect(await failureOf(movements)).toBe('immutable');
    const changes = (): Promise<unknown> =>
      database.asOwner((sql) => sql`truncate voxsol.contact_changes cascade`);
    expect(await failureOf(changes)).toBe('immutable');
  });

  it('can not update an audit row, and even the owner is refused by the trigger', async () => {
    const user = await newUser(database.app);
    await appendAudit(database.app, user.id, {
      kind: 'signature',
      proposalId: null,
      data: { signature: signature('s') },
    });
    const update = (): Promise<unknown> =>
      database.app`update voxsol.audit_log set kind = 'intent' where user_id = ${user.id}`;
    expect(await failureOf(update)).toBe('permission_denied');
    const asOwner = (work: string): Promise<unknown> =>
      database.asOwner(async (sql) => {
        if (work === 'update') await sql`update voxsol.audit_log set kind = 'intent'`;
        if (work === 'delete') await sql`delete from voxsol.audit_log`;
        if (work === 'truncate') await sql`truncate voxsol.audit_log`;
      });
    expect(await failureOf(() => asOwner('update'))).toBe('immutable');
    expect(await failureOf(() => asOwner('delete'))).toBe('immutable');
    expect(await failureOf(() => asOwner('truncate'))).toBe('immutable');
  });

  it('can not change what a proposal showed or the bounds the user approved', async () => {
    const user = await newUser(database.app);
    const { id } = await createProposal(database.app, user.id, swapProposal());
    const changes = [
      () => database.app`update voxsol.proposals set input_amount = 1 where id = ${id}`,
      () => database.app`update voxsol.proposals set min_output_amount = 1 where id = ${id}`,
      () => database.app`update voxsol.proposals set preview_text = 'x' where id = ${id}`,
      () => database.app`update voxsol.proposals set user_id = user_id where id = ${id}`,
    ];
    for (const change of changes) expect(await failureOf(change)).toBe('permission_denied');
  });

  it('can not change a verified wallet, even by writing the column directly', async () => {
    const user = await newUser(database.app);
    const other = address('someone else');
    const write = (): Promise<unknown> =>
      database.app`update voxsol.users set wallet_address = ${other} where id = ${user.id}`;
    expect(await failureOf(write)).toBe('wallet_mismatch');
  });
});
