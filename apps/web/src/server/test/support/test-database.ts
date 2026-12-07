/**
 * A real Postgres (PGlite) inside the test process, migrated, reached as
 * the app's own role with production's driver options: @voxsol/db's own
 * test database. The package exports only its runtime API, so this reaches
 * its test support by path; its imports (PGlite, postgres.js) resolve from
 * that package's own dependencies. Each test file starts one, which takes a
 * second or two.
 */
export {
  startTestDatabase,
  type TestDatabase,
} from '../../../../../../packages/db/test/support/database.ts';

/** How long beforeAll may take to start and migrate the database. */
export const DATABASE_START_TIMEOUT_MS = 60_000;
