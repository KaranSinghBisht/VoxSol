import type { Db, Tx } from '../client.ts';
import { MigrationError, type Migration } from './migrations.ts';

/**
 * The runner's own bookkeeping, created before anything else. The schema and
 * this table are locked down again by the first migration.
 */
const BOOTSTRAP_SQL = `
create schema if not exists voxsol;
create table if not exists voxsol.schema_migrations (
  version integer primary key check (version > 0),
  name text not null unique,
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz not null default now()
);
`;

export interface MigrateResult {
  /** File names applied by this run, in order. Empty when the database was up to date. */
  readonly applied: readonly string[];
  /** How many migrations the database has now. */
  readonly total: number;
}

interface AppliedRow {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

/** Refuses a database whose record doesn't match the files: one edited after it ran, or one we don't have. */
function checkApplied(applied: readonly AppliedRow[], migrations: readonly Migration[]): void {
  for (const row of applied) {
    const file = migrations[row.version - 1];
    if (file === undefined) throw new MigrationError('migration_unknown', row.name);
    if (file.name !== row.name || file.checksum !== row.checksum) {
      throw new MigrationError('migration_changed', row.name);
    }
  }
}

async function applyPending(tx: Tx, migrations: readonly Migration[]): Promise<MigrateResult> {
  const applied = await tx<AppliedRow[]>`
    select version, name, checksum from voxsol.schema_migrations order by version
  `;
  checkApplied(applied, migrations);
  const pending = migrations.slice(applied.length);
  for (const migration of pending) {
    // The one place this package runs SQL text that is not a tagged
    // template: whole files from migrations/, in the repository, with no
    // parameters. Simple protocol, so a file may hold many statements.
    await tx.unsafe(migration.sql);
    await tx`
      insert into voxsol.schema_migrations (version, name, checksum)
      values (${migration.version}, ${migration.name}, ${migration.checksum})
    `;
  }
  return { applied: pending.map((migration) => migration.name), total: migrations.length };
}

/**
 * Applies the pending migrations, in order, all in one transaction: either
 * every one lands or none does. A transaction-scoped advisory lock makes a
 * second runner wait and then find nothing left to do; being
 * transaction-scoped, it also works through a pooler in transaction mode.
 */
export async function migrate(db: Db, migrations: readonly Migration[]): Promise<MigrateResult> {
  return db.begin<MigrateResult>(async (tx) => {
    await tx`set local lock_timeout = '30s'`;
    await tx`select pg_advisory_xact_lock(hashtextextended('voxsol.migrate', 0))`;
    await tx.unsafe(BOOTSTRAP_SQL);
    return applyPending(tx, migrations);
  });
}
