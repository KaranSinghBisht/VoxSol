/**
 * `@voxsol/db/testing`: the in-process test database (PGlite, migrated,
 * reached as the app's own role with production's driver options), for
 * other packages' tests. Tests only: it starts a Postgres in the calling
 * process, and its imports (PGlite, pglite-socket) are this package's
 * development dependencies, which no deployment installs.
 */
export { startTestDatabase, type TestDatabase, type TestDatabaseOptions } from './database.ts';
export { ageAgentRequest, ageDeletionRequest, ageOAuth, ageProposal } from './ageing.ts';
export { proposeGrant } from './grants.ts';
