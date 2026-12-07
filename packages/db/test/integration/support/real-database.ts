import postgres from 'postgres';
import { POOLER_SAFE_OPTIONS, type Db, type Tx } from '../../../src/client.ts';
import { loadMigrations } from '../../../src/migrate/migrations.ts';
import { migrate } from '../../../src/migrate/runner.ts';

/**
 * A real Postgres for the race tests, where transactions truly run at the
 * same time and locks truly block, unlike PGlite. TEST_DATABASE_URL must
 * point at a throwaway database whose login is a superuser: each run drops
 * the voxsol schema and the voxsol_app role and migrates from scratch.
 * Local runs have no TLS; production connections verify it (src/client.ts).
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (process.env.REQUIRE_TEST_DATABASE === '1' && TEST_DATABASE_URL === undefined) {
  throw new Error('REQUIRE_TEST_DATABASE is set but TEST_DATABASE_URL is not');
}

export interface RealDatabase {
  /** The superuser connection, for setup and for watching who waits. */
  readonly owner: Db;
  /** A new connection logged in as the owner and switched to voxsol_app, like the deployed app. */
  readonly connectApp: () => Promise<Db>;
  /**
   * Opens a transaction on a connection of its own, takes a lock with
   * `lock`, and keeps it until `release` is called: the gate a race lines
   * up behind.
   */
  readonly hold: (lock: (tx: Tx) => Promise<unknown>) => Promise<{ release: () => Promise<void> }>;
  readonly stop: () => Promise<void>;
}

function connect(url: string): Db {
  return postgres(url, { ...POOLER_SAFE_OPTIONS, max: 1, ssl: false, idle_timeout: 0 });
}

export async function startRealDatabase(url: string): Promise<RealDatabase> {
  const clients: Db[] = [];
  const owner = connect(url);
  clients.push(owner);
  await owner`drop schema if exists voxsol cascade`;
  await owner`
    do $$ begin
      if exists (select from pg_roles where rolname = 'voxsol_app') then
        drop owned by voxsol_app;
        drop role voxsol_app;
      end if;
    end $$
  `;
  await migrate(owner, loadMigrations());
  const connectApp = async (): Promise<Db> => {
    const client = connect(url);
    clients.push(client);
    // One connection per client, so the role stays set for its session.
    await client`set role voxsol_app`;
    return client;
  };
  const hold = async (lock: (tx: Tx) => Promise<unknown>) => {
    const holder = connect(url);
    clients.push(holder);
    let letGo = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    let locked = (): void => undefined;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const done = holder.begin(async (tx) => {
      await lock(tx);
      locked();
      await released;
    });
    await isLocked;
    return {
      release: async (): Promise<void> => {
        letGo();
        await done;
      },
    };
  };
  const stop = async (): Promise<void> => {
    await Promise.all(clients.map((client) => client.end({ timeout: 2 })));
  };
  return { owner, connectApp, hold, stop };
}

/**
 * Waits until `count` sessions are blocked waiting for a lock, so a race
 * is known to have lined up before the lock holder lets go. Gives up after
 * five seconds and says so.
 */
export async function waitForBlocked(owner: Db, count: number): Promise<boolean> {
  for (let tries = 0; tries < 100; tries += 1) {
    const [row] = await owner<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
      where wait_event_type = 'Lock' and datname = current_database()
    `;
    if ((row?.n ?? 0) >= count) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}
