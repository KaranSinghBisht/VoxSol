import type { Queryable } from '../client.ts';
import { appsPart } from './oauth-apps.ts';
import { grantsPart } from './oauth-grants.ts';
import { requestsPart } from './oauth-requests.ts';
import { tokensPart } from './oauth-tokens.ts';
import type { OAuthStore } from './oauth-types.ts';

/**
 * The Claude connection's store on Postgres (migration 0014), for a pool:
 * each method runs its own statement or transaction. It passes the shared
 * contract (test/support/oauth-contract.ts), and its two locks that matter
 * most, one code redeemed twice and one refresh token rotated twice, have
 * race tests on a real Postgres (test/integration/oauth-races.test.ts).
 */
export function oauthStore(db: Queryable): OAuthStore {
  return { ...requestsPart(db), ...grantsPart(db), ...tokensPart(db), ...appsPart(db) };
}
