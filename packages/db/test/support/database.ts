import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import postgres from 'postgres';
import { POOLER_SAFE_OPTIONS, type Db, type Tx } from '../../src/client.ts';
import { loadMigrations } from '../../src/migrate/migrations.ts';
import { migrate } from '../../src/migrate/runner.ts';
import { snapshotOf } from './snapshot.ts';

/**
 * A real Postgres (PGlite: Postgres compiled to WebAssembly) inside the test
 * process, reached by the same driver and options production uses, over a
 * Unix socket in a temporary folder: no Docker, no network, no port.
 *
 * PGlite runs one database session, and the socket server multiplexes every
 * connection onto it, one transaction at a time. So session settings are
 * shared by all connections: once migrated, the session runs as voxsol_app,
 * the role the deployed app logs in as, and owner work goes through
 * `asOwner`, which switches role for one transaction only. Two connections
 * never run inside each other's transactions: the server queues the second.
 */
export interface TestDatabase {
  /** Runs as voxsol_app once migrated. Before that, as PGlite's superuser. */
  readonly app: Db;
  /** Raw superuser connection. Only owner-like before migrations; afterwards use asOwner. */
  readonly owner: Db;
  /** Runs `work` in a transaction as the owner (PGlite's superuser), for setup and tampering on purpose. */
  readonly asOwner: <T>(work: (sql: Tx) => Promise<T>) => Promise<T>;
  /** Another connection as voxsol_app, for racing two requests. */
  readonly connectApp: () => Db;
  /** The Unix socket PGlite listens on, for tests that put something in front of it. */
  readonly socketPath: string;
  readonly stop: () => Promise<void>;
}

export interface TestDatabaseOptions {
  /** Apply the migrations. Default true. */
  readonly migrate?: boolean;
}

/** The roles every Supabase project has, so the migrations' revokes run as they will there. */
async function createSupabaseRoles(owner: Db): Promise<void> {
  await owner`create role anon nologin`;
  await owner`create role authenticated nologin`;
  await owner`create role service_role nologin bypassrls`;
}

/** A PGlite that the production driver can reach, over a Unix socket in a temporary folder. */
interface Served {
  readonly socketPath: string;
  readonly connect: () => Db;
  /** Closes the connections and the socket, and leaves PGlite running. */
  readonly stop: () => Promise<void>;
}

async function serve(pglite: PGlite): Promise<Served> {
  const dir = mkdtempSync(join(tmpdir(), 'voxsol-db-'));
  const socketPath = join(dir, '.s.PGSQL.5432');
  const server = new PGLiteSocketServer({
    db: pglite,
    path: socketPath,
    maxConnections: 8,
  });
  await server.start();
  const clients: Db[] = [];
  const connect = (): Db => {
    const client = postgres({
      ...POOLER_SAFE_OPTIONS,
      host: dir,
      port: 5432,
      database: 'postgres',
      username: 'postgres',
      max: 1,
      connect_timeout: 5,
    });
    clients.push(client);
    return client;
  };
  const stop = async (): Promise<void> => {
    await Promise.all(clients.map((client) => client.end({ timeout: 1 })));
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  return { socketPath, connect, stop };
}

/** Creates a database from nothing, as Supabase and the migrate command would, and saves its folder. */
async function build(migrated: boolean): Promise<Blob> {
  const pglite = await PGlite.create();
  const { connect, stop } = await serve(pglite);
  const owner = connect();
  await createSupabaseRoles(owner);
  if (migrated) await migrate(owner, loadMigrations());
  await stop();
  await pglite.exec('checkpoint');
  const folder = await pglite.dumpDataDir('none');
  await pglite.close();
  return folder;
}

export async function startTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const migrated = options.migrate !== false;
  const loadDataDir = await snapshotOf(migrated ? 'migrated' : 'bare', () => build(migrated));
  const pglite = await PGlite.create({ loadDataDir });
  const { socketPath, connect, stop: stopServing } = await serve(pglite);
  const owner = connect();
  if (migrated) await owner`set role voxsol_app`;
  const asOwner = async <T>(work: (sql: Tx) => Promise<T>): Promise<T> => {
    const result = (await owner.begin(async (tx) => {
      await tx`set local role postgres`;
      return work(tx);
    })) as T;
    // Owner work must not leave the shared session as anyone but the app.
    const [role] = await owner`select current_user as name`;
    if (migrated && role?.name !== 'voxsol_app') throw new Error('asOwner left the role changed');
    return result;
  };
  const stop = async (): Promise<void> => {
    await stopServing();
    await pglite.close();
  };
  return { app: connect(), owner, asOwner, connectApp: connect, socketPath, stop };
}
