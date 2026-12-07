import { isIP } from 'node:net';
import { checkServerIdentity, type ConnectionOptions } from 'node:tls';
import postgres from 'postgres';
import { DbError } from './errors.ts';
import { SUPABASE_ROOT_CA } from './tls/supabase-ca.ts';

/** A connection pool. Create one per server instance, at module scope. */
export type Db = postgres.Sql;
/** The handle a transaction callback receives. */
export type Tx = postgres.TransactionSql;
/** Every query function takes either, so callers can group calls in one transaction. */
export type Queryable = Db | Tx;

/**
 * Settings every connection needs behind Supabase's shared pooler in
 * transaction mode, which hands the server connection to another client
 * after each transaction. So nothing may outlive one: no named prepared
 * statements (`prepare: false`), and no queries pipelined behind another
 * on the same connection (`max_pipeline: 1`), which the pooler can answer
 * out of order. Notices are dropped: postgres.js would print them.
 */
export const POOLER_SAFE_OPTIONS = {
  prepare: false,
  max_pipeline: 1,
  onnotice: false,
  connection: { application_name: 'voxsol' },
} as const;

/**
 * Sizing for one Vercel function instance. With Fluid compute an instance
 * serves several requests at once, so the pool allows a few connections
 * (one would queue them all), closes idle ones after 5 seconds and replaces
 * each after 5 minutes. A waiting query gives up after 10 seconds instead
 * of hanging the request.
 */
const SERVERLESS_POOL = {
  max: 3,
  idle_timeout: 5,
  max_lifetime: 300,
  connect_timeout: 10,
  queue_timeout: 10,
} as const;

export interface DbOptions {
  /** Connections this instance may open at once. Default 3. */
  readonly max?: number;
  /**
   * The root certificate (PEM) the server's certificate must chain to.
   * Defaults to SUPABASE_ROOT_CA; tests pass their own.
   */
  readonly caCertificate?: string;
}

/**
 * The connection string, checked for shape without ever echoing it: it
 * holds the database password. No query string is accepted: sslmode,
 * sslrootcert and the like there would change how postgres.js checks the
 * server's certificate.
 */
export function parseDatabaseUrl(value: string | undefined): URL {
  if (value === undefined || value === '') throw new DbError('config_invalid');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DbError('config_invalid');
  }
  const scheme = url.protocol === 'postgres:' || url.protocol === 'postgresql:';
  const missing = url.hostname === '' || url.username === '' || url.password === '';
  if (!scheme || missing || url.search !== '' || url.hash !== '') {
    throw new DbError('config_invalid');
  }
  return url;
}

/**
 * TLS that verifies the server: its certificate must chain to `ca` and
 * name the host we dialled. A server that offers no TLS, a certificate from
 * another authority or for another name, all fail the connection
 * (tls_unverified). Without a certificate to check against, nothing
 * connects (tls_ca_missing).
 */
export function verifiedTls(url: URL, ca: string | null): ConnectionOptions {
  if (ca === null || ca === '') throw new DbError('tls_ca_missing');
  const servername = isIP(url.hostname) === 0 ? url.hostname : undefined;
  return { ca, rejectUnauthorized: true, servername, checkServerIdentity };
}

/** A pool for the app's server code, from DATABASE_URL. Connects lazily, on the first query. */
export function createDb(databaseUrl: string | undefined, options: DbOptions = {}): Db {
  const url = parseDatabaseUrl(databaseUrl);
  const max = options.max ?? SERVERLESS_POOL.max;
  if (!Number.isInteger(max) || max < 1 || max > 20) throw new DbError('config_invalid');
  const ssl = verifiedTls(url, options.caCertificate ?? SUPABASE_ROOT_CA);
  return postgres(url.href, { ...POOLER_SAFE_OPTIONS, ...SERVERLESS_POOL, max, ssl });
}
