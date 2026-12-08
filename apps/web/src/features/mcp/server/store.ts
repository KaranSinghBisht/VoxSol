import 'server-only';

/**
 * What the authorization server keeps, behind the smallest interface its
 * handlers need. The interface lives with the data, in `@voxsol/db`
 * (src/oauth/oauth-types.ts); the live store is `oauthStore(db)` there, on
 * Postgres (migration 0013), and the tests' copy in memory is
 * test/memory-store.ts. Both pass one contract suite
 * (`@voxsol/db/oauth-contract`). Every method is one atomic step, and the
 * store decides every time by its own clock, so callers pass lifetimes.
 */
export type {
  AccessLookup,
  CodeRecord,
  ConnectionEvent,
  Grant,
  ListedGrant,
  NewGrant,
  OAuthStore,
  PendingRequest,
  RedeemedCode,
  RevokedBy,
  RotatedRefresh,
  TokenRecord,
} from '@voxsol/db';
