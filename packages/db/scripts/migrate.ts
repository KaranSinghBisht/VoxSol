/**
 * Applies pending migrations to the database at DATABASE_URL:
 *   pnpm --filter @voxsol/db migrate
 *
 * Run it with the owner's connection string (Supabase's `postgres` role,
 * session pooler, port 5432), never the app's: the app's role can't create
 * tables. The README says how to set the variable without leaving the
 * password in your shell history. Refuses to run without it, and never
 * prints it.
 *
 * Node runs this file as it is (type stripping), so imports name .ts files,
 * and it imports only what needs neither Next.js nor @voxsol/intents.
 */
import postgres from 'postgres';
import { parseDatabaseUrl, POOLER_SAFE_OPTIONS, verifiedTls } from '../src/client.ts';
import { DbError, toDbError } from '../src/errors.ts';
import { loadMigrations, MigrationError } from '../src/migrate/migrations.ts';
import { migrate } from '../src/migrate/runner.ts';
import { SUPABASE_ROOT_CA } from '../src/tls/supabase-ca.ts';

function describe(error: unknown): string {
  if (error instanceof MigrationError) return `${error.code} (${error.migration})`;
  const known = error instanceof DbError ? error : toDbError(error);
  return known.sqlState === undefined ? known.code : `${known.code} (SQLSTATE ${known.sqlState})`;
}

async function main(): Promise<number> {
  const value = process.env.DATABASE_URL;
  if (value === undefined || value === '') {
    process.stderr.write('DATABASE_URL is not set. Nothing was changed.\n');
    return 1;
  }
  const url = parseDatabaseUrl(value);
  const migrations = loadMigrations();
  // The owner's login travels on this connection: verify the server first.
  const ssl = verifiedTls(url, SUPABASE_ROOT_CA);
  const db = postgres(url.href, { ...POOLER_SAFE_OPTIONS, max: 1, ssl });
  try {
    const result = await migrate(db, migrations);
    const names = result.applied.length === 0 ? 'none' : result.applied.join(', ');
    process.stdout.write(
      `Applied: ${names}. The database has ${String(result.total)} migrations.\n`,
    );
    return 0;
  } finally {
    await db.end({ timeout: 5 });
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`Migration failed, nothing was changed: ${describe(error)}\n`);
  process.exitCode = 1;
}
