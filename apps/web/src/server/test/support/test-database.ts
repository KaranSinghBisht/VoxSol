/**
 * A real Postgres (PGlite) inside the test process, migrated, reached as
 * the app's own role with production's driver options: @voxsol/db's own
 * test database, from its `@voxsol/db/testing` export. Each test file
 * starts one, which takes a second or two.
 */
export {
  ageAgentRequest,
  ageDeletionRequest,
  ageOAuth,
  ageProposal,
  startTestDatabase,
  type TestDatabase,
} from '@voxsol/db/testing';

/** How long beforeAll may take to start and migrate the database. */
export const DATABASE_START_TIMEOUT_MS = 60_000;
