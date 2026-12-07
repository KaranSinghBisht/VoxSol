import 'server-only';
import { createDb, DbError, type Db } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';

/**
 * Why there is no database to use. None of these is an outage: each is
 * missing setup, fixed only by setting a variable or committing the
 * certificate, so callers answer "not configured" (db-response.ts).
 * - url_missing: DATABASE_URL is unset or empty
 * - url_malformed: DATABASE_URL isn't a postgres URL with a user, a
 *   password and a host and nothing after the path (@voxsol/db refuses a
 *   query string)
 * - certificate_missing: packages/db/src/tls/supabase-ca.ts has no
 *   certificate yet, so nothing may connect
 */
export type DbUnavailableReason = 'url_missing' | 'url_malformed' | 'certificate_missing';

/** A ready database, or why there is none. Never the connection string or any part of it. */
export type DbAccess =
  | { readonly ok: true; readonly db: Db }
  | { readonly ok: false; readonly reason: DbUnavailableReason };

/** Builds a pool from a connection string; createDb in production, a stand-in in tests. */
export type CreateDb = (databaseUrl: string) => Db;

/**
 * A getter for this server instance's database. The first call that finds
 * a usable DATABASE_URL creates the pool, which connects lazily on its first
 * query; every later call returns that same pool, since a server instance's
 * environment doesn't change while it runs. Until then each call checks the
 * environment again, which costs no connection.
 */
export function createDbAccess(create: CreateDb = createDb): (env?: EnvSource) => DbAccess {
  let pool: Db | null = null;
  return (env: EnvSource = process.env): DbAccess => {
    if (pool !== null) return { ok: true, db: pool };
    const url = env.DATABASE_URL;
    if (url === undefined || url === '') return { ok: false, reason: 'url_missing' };
    let created: Db;
    try {
      created = create(url);
    } catch (error) {
      return { ok: false, reason: unavailableReason(error) };
    }
    pool = created;
    return { ok: true, db: created };
  };
}

/**
 * Only the two setup refusals of createDb are expected. Anything else it
 * throws is a bug, rethrown as it is: its message is the package's fixed
 * code, never the URL.
 */
function unavailableReason(error: unknown): DbUnavailableReason {
  if (error instanceof DbError && error.code === 'config_invalid') return 'url_malformed';
  if (error instanceof DbError && error.code === 'tls_ca_missing') return 'certificate_missing';
  throw error;
}

/**
 * The app's database: one pool per server instance, from DATABASE_URL, read
 * when first asked for, never at build time or import. Server code calls
 * `getDb()` in a request and handles `{ ok: false }` with
 * notConfiguredResponse() from db-response.ts.
 */
export const getDb: (env?: EnvSource) => DbAccess = createDbAccess();
