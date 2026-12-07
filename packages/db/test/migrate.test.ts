import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadMigrations,
  MigrationError,
  toMigrations,
  type Migration,
} from '../src/migrate/migrations.ts';
import { migrate } from '../src/migrate/runner.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const run = promisify(execFile);

async function appliedVersions(database: TestDatabase): Promise<string[]> {
  const rows = await database.owner`select name from voxsol.schema_migrations order by version`;
  return rows.map((row) => String(row.name));
}

async function tableExists(database: TestDatabase, name: string): Promise<boolean> {
  const rows = await database.owner`select to_regclass(${`voxsol.${name}`}) is not null as found`;
  return rows[0]?.found === true;
}

function nth(migrations: readonly Migration[], index: number): Migration {
  const migration = migrations[index];
  if (migration === undefined) throw new Error(`no migration at ${String(index)}`);
  return migration;
}

async function migrationError(call: Promise<unknown>): Promise<MigrationError> {
  const error: unknown = await call.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(MigrationError);
  return error as MigrationError;
}

describe('migration files', () => {
  it('are numbered from 1 with no gaps, and each has a checksum', () => {
    const migrations = loadMigrations();
    expect(migrations.map((migration) => migration.version)).toEqual(
      migrations.map((_, index) => index + 1),
    );
    expect(migrations.map((migration) => migration.name)).toContain('0006_audit_log.sql');
    for (const migration of migrations) expect(migration.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a badly named file and a gap in the numbers', () => {
    expect(() => toMigrations([{ name: '0001-init.sql', sql: '' }])).toThrow(MigrationError);
    expect(() =>
      toMigrations([
        { name: '0001_a.sql', sql: '' },
        { name: '0003_c.sql', sql: '' },
      ]),
    ).toThrow(/migration_sequence_gap/);
  });
});

describe('migrate', () => {
  let database: TestDatabase;

  beforeEach(async () => {
    database = await startTestDatabase({ migrate: false });
  });

  afterEach(async () => {
    await database.stop();
  });

  it('applies every migration in order, then finds nothing to do the second time', async () => {
    const migrations = loadMigrations();
    const first = await migrate(database.owner, migrations);
    expect(first.applied).toEqual(migrations.map((migration) => migration.name));
    expect(await appliedVersions(database)).toEqual(first.applied);

    const second = await migrate(database.owner, migrations);
    expect(second).toEqual({ applied: [], total: migrations.length });
    expect(await appliedVersions(database)).toEqual(first.applied);
  });

  it('applies only the new migrations to a database that has the earlier ones', async () => {
    const migrations = loadMigrations();
    await migrate(database.owner, migrations.slice(0, 2));
    const result = await migrate(database.owner, migrations);
    expect(result.applied).toEqual(migrations.slice(2).map((migration) => migration.name));
  });

  it('applies all or nothing: a failing migration leaves no trace of the ones before it', async () => {
    const migrations = loadMigrations();
    const broken: Migration[] = [
      ...migrations.slice(0, 2),
      { ...nth(migrations, 2), sql: 'create table voxsol.oops (;' },
    ];
    await expect(migrate(database.owner, broken)).rejects.toThrow();
    expect(await tableExists(database, 'users')).toBe(false);
    expect(await tableExists(database, 'schema_migrations')).toBe(false);
  });

  it('refuses to run when an applied migration was edited afterwards', async () => {
    const migrations = loadMigrations();
    await migrate(database.owner, migrations.slice(0, 1));
    const edited = [{ ...nth(migrations, 0), checksum: 'f'.repeat(64) }, ...migrations.slice(1)];
    const error = await migrationError(migrate(database.owner, edited));
    expect(error.code).toBe('migration_changed');
    expect(error.migration).toBe('0001_foundation.sql');
    expect(await tableExists(database, 'invites')).toBe(false);
  });

  it('refuses a database that has a migration these files do not', async () => {
    const migrations = loadMigrations();
    await migrate(database.owner, migrations);
    const error = await migrationError(migrate(database.owner, migrations.slice(0, 3)));
    expect(error.code).toBe('migration_unknown');
  });

  it('lets two runners race: one applies everything, the other waits and applies nothing', async () => {
    const migrations = loadMigrations();
    // Before the migrations, `app` is a second owner connection (see support/database.ts).
    const [a, b] = await Promise.all([
      migrate(database.owner, migrations),
      migrate(database.app, migrations),
    ]);
    expect([a.applied.length, b.applied.length].sort()).toEqual([0, migrations.length]);
    expect(await appliedVersions(database)).toHaveLength(migrations.length);
  });
});

describe('pnpm --filter @voxsol/db migrate', () => {
  async function runCli(env: Record<string, string>) {
    return run(process.execPath, ['scripts/migrate.ts'], {
      cwd: PACKAGE_DIR,
      env: { PATH: process.env.PATH ?? '', ...env },
    }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error: unknown) => error as { code: number; stdout: string; stderr: string },
    );
  }

  it('refuses to run without DATABASE_URL', async () => {
    const result = await runCli({});
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('DATABASE_URL is not set');
  });

  it('refuses a malformed DATABASE_URL without printing it', async () => {
    const result = await runCli({ DATABASE_URL: 'mysql://karan:hunter2secret@example.invalid/db' });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('config_invalid');
    expect(result.stderr).not.toContain('hunter2secret');
    expect(result.stdout).not.toContain('hunter2secret');
  });
});
