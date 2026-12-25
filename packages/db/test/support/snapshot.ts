import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadMigrations } from '../../src/migrate/migrations.ts';

/**
 * Creating a Postgres cluster and migrating it takes seconds of CPU, and 86
 * test files each need one. So the first to need it saves its data folder,
 * and the rest load that file, which takes a fraction of the time.
 *
 * The file's name is a hash of everything that shaped it, so a changed
 * migration, runner or PGlite makes a new one and an old one is never read.
 */
const CACHE = new URL('../../node_modules/.cache/voxsol-test-db/', import.meta.url);

/** The code that shapes a snapshot, besides the migrations themselves. */
const SHAPED_BY = ['../../src/migrate/runner.ts', './database.ts', './snapshot.ts'];

/** `bare` has Supabase's roles and nothing else; `migrated` has every migration too. */
export type SnapshotKind = 'bare' | 'migrated';

function keyOf(kind: SnapshotKind): string {
  const hash = createHash('sha256').update(kind);
  // pnpm puts the version in the path this resolves to.
  hash.update(createRequire(import.meta.url).resolve('@electric-sql/pglite'));
  for (const path of SHAPED_BY) hash.update(readFileSync(new URL(path, import.meta.url)));
  for (const { name, checksum } of loadMigrations()) hash.update(`${name}:${checksum}\n`);
  return `${kind}-${hash.digest('hex').slice(0, 32)}.tar`;
}

function read(file: URL): Blob | null {
  try {
    return new Blob([readFileSync(file)], { type: 'application/x-tar' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Renamed into place, so another test process never reads half a file. */
async function save(name: string, snapshot: Blob): Promise<void> {
  mkdirSync(CACHE, { recursive: true });
  const partial = new URL(`${name}.${randomUUID()}.partial`, CACHE);
  writeFileSync(partial, Buffer.from(await snapshot.arrayBuffer()));
  renameSync(partial, new URL(name, CACHE));
}

/** Drops the snapshots of this kind that no longer match the code: each is about 45 MB. */
function dropOthers(kind: SnapshotKind, keep: string): void {
  for (const name of readdirSync(CACHE)) {
    const stale = name.startsWith(`${kind}-`) && name.endsWith('.tar') && name !== keep;
    if (stale) rmSync(new URL(name, CACHE), { force: true });
  }
}

/**
 * The data folder of a new test database. Files that start together before
 * there is one each `build` their own, and the last to finish is kept.
 */
export async function snapshotOf(kind: SnapshotKind, build: () => Promise<Blob>): Promise<Blob> {
  const name = keyOf(kind);
  const saved = read(new URL(name, CACHE));
  if (saved !== null) return saved;
  const built = await build();
  await save(name, built);
  dropOthers(kind, name);
  return built;
}
