import 'server-only';
import { DbError, oauthStore, type Db } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { logServerWarning, type ServerLog } from '@/observability/server-log';
import { getDb, type DbAccess } from '@/server/db';
import type { OAuthStore } from './store';

/**
 * A store whose every call fails as an outage: what the routes get when
 * no database is configured, so a request that needs none (discovery, or
 * an authorization request refused before anything is stored) still gets
 * its answer, and one that needs one hears 503 or temporarily_unavailable.
 */
function unconfiguredStore(): OAuthStore {
  const fail = () => Promise.reject(new DbError('unavailable'));
  return {
    savePendingRequest: fail,
    claimPendingRequest: fail,
    takePendingRequest: fail,
    createGrant: fail,
    redeemCode: fail,
    saveTokens: fail,
    revokeForMismatch: fail,
    rotateRefreshToken: fail,
    findAccessToken: fail,
    listGrants: fail,
    listConnectionEvents: fail,
    revokeGrantForUser: fail,
    revokeByToken: fail,
  };
}

let missingLogged = false;

/**
 * The database and its OAuth store for one request, or the store that says
 * there is none (logged once per instance: the switch is on without one).
 */
export function liveStore(
  env: EnvSource,
  access: (env: EnvSource) => DbAccess = getDb,
  log: ServerLog = logServerWarning,
): { readonly store: OAuthStore; readonly db: Db | null } {
  const found = access(env);
  if (!found.ok) {
    if (!missingLogged) log('mcp.db_not_configured', { reason: found.reason });
    missingLogged = true;
    return { store: unconfiguredStore(), db: null };
  }
  return { store: oauthStore(found.db), db: found.db };
}
