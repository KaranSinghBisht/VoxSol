import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestAccountDeletion } from '../src/users/deletion.ts';
import { ageDeletionRequest } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newUser } from './support/fixtures.ts';

/**
 * With search_path = '' PostgreSQL still looks in the session's temporary
 * schema first for type names. A session that plants a type called uuid
 * would have its check run inside any security definer function that uses
 * one, with the owner's rights (migration 0018).
 */

const SAFE = 'search_path=pg_catalog, pg_temp';
/** Built-in types the functions name; a planted domain of each name records who ran it. */
const PLANTED = [
  'uuid',
  'text',
  'timestamptz',
  'int4',
  'int8',
  'bool',
  'jsonb',
  'bytea',
  'numeric',
];

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

class RollBack extends Error {}

describe('the session’s temporary schema', () => {
  it('comes last for every routine in voxsol, now and in every later migration', async () => {
    const rows = await database.asOwner(
      (sql) => sql<{ routine: string; config: string[] | null }[]>`
        select p.oid::regprocedure::text as routine, p.proconfig as config
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'voxsol' and p.prokind in ('f', 'p')
        order by 1
      `,
    );
    expect(rows.length).toBeGreaterThan(40);
    for (const { routine, config } of rows) {
      const paths = (config ?? []).filter((each) => each.startsWith('search_path='));
      expect([routine, paths]).toEqual([routine, [SAFE]]);
    }
  });

  it('runs none of the app role’s planted code with the owner’s rights', async () => {
    const due = await newUser(database.app);
    await requestAccountDeletion(database.app, due.id);
    await ageDeletionRequest(database, due.id, 'due');
    const ran = await database.app
      .begin(async (tx) => {
        await tx`create temp table ran (by_role text not null)`;
        await tx.unsafe(`
          create function pg_temp.planted(value anyelement) returns boolean
          language sql as $$ insert into pg_temp.ran values (current_user) returning true $$
        `);
        for (const type of PLANTED) {
          await tx.unsafe(
            `create domain pg_temp.${type} as pg_catalog.${type} check (pg_temp.planted(value))`,
          );
        }
        await tx`select * from voxsol.erase_due_users(${1}::pg_catalog.int4)`;
        await tx`select voxsol.note_sanctions_warnings(${''}::pg_catalog.text, ${false}::pg_catalog.bool)`;
        const rows = await tx<{ by_role: string }[]>`select by_role from pg_temp.ran`;
        throw new RollBack(JSON.stringify(rows.map((row) => row.by_role)));
      })
      .catch((error: unknown) => {
        if (error instanceof RollBack) return JSON.parse(error.message) as string[];
        throw error;
      });
    expect(ran.filter((role) => role !== 'voxsol_app')).toEqual([]);
  });
});
