import { randomUUID } from 'node:crypto';
import type {
  AccessLookup,
  CodeRecord,
  Grant,
  OAuthStore,
  PendingRequest,
  RedeemedCode,
  RotatedRefresh,
  TokenRecord,
} from '../store';

interface StoredRequest {
  readonly request: PendingRequest;
  readonly expiresAt: number;
  userId: string | null;
}

interface StoredCode {
  readonly record: CodeRecord;
  readonly grantId: string;
  readonly expiresAt: number;
  used: boolean;
}

interface StoredToken {
  readonly kind: TokenRecord['kind'];
  readonly grantId: string;
  readonly expiresAt: number;
  retired: boolean;
}

/**
 * The store's contract in memory, for tests: what the SQL in the README
 * does, with the clock injected. Each method runs to completion without
 * awaiting anything, so each is atomic in a single-threaded test.
 */
export function memoryStore(clock: () => number) {
  const requests = new Map<string, StoredRequest>();
  const grants = new Map<string, Grant & { revoked: boolean }>();
  const codes = new Map<string, StoredCode>();
  const tokens = new Map<string, StoredToken>();

  const live = (grantId: string) => {
    const grant = grants.get(grantId);
    return grant !== undefined && !grant.revoked ? grant : null;
  };
  const revoke = (grantId: string) => {
    const grant = grants.get(grantId);
    if (grant !== undefined) grant.revoked = true;
  };
  const add = (grantId: string, records: readonly TokenRecord[]) => {
    for (const { hash, kind, lifetimeSeconds } of records) {
      tokens.set(hash, {
        kind,
        grantId,
        expiresAt: clock() + lifetimeSeconds * 1000,
        retired: false,
      });
    }
  };
  const plain = (grant: Grant): Grant => ({
    id: grant.id,
    userId: grant.userId,
    clientId: grant.clientId,
    claimedName: grant.claimedName,
    redirectUri: grant.redirectUri,
    scopes: grant.scopes,
    resource: grant.resource,
    createdAt: grant.createdAt,
  });

  const store: OAuthStore = {
    savePendingRequest(hash, request, lifetimeSeconds) {
      requests.set(hash, { request, expiresAt: clock() + lifetimeSeconds * 1000, userId: null });
      return Promise.resolve();
    },
    claimPendingRequest(hash, userId) {
      const stored = requests.get(hash);
      if (stored === undefined || stored.expiresAt <= clock()) return Promise.resolve(null);
      stored.userId ??= userId;
      return Promise.resolve(stored.userId === userId ? stored.request : null);
    },
    takePendingRequest(hash, userId) {
      const stored = requests.get(hash);
      if (stored === undefined || stored.expiresAt <= clock() || stored.userId !== userId)
        return Promise.resolve(null);
      requests.delete(hash);
      return Promise.resolve(stored.request);
    },
    createGrant(grant, code) {
      const created = { ...grant, id: randomUUID(), createdAt: clock(), revoked: false };
      grants.set(created.id, created);
      const expiresAt = clock() + code.lifetimeSeconds * 1000;
      codes.set(code.hash, { record: code, grantId: created.id, expiresAt, used: false });
      return Promise.resolve(plain(created));
    },
    redeemCode(hash): Promise<RedeemedCode> {
      const stored = codes.get(hash);
      if (stored === undefined) return Promise.resolve({ status: 'invalid' });
      if (stored.used) {
        revoke(stored.grantId);
        return Promise.resolve({ status: 'reused' });
      }
      stored.used = true;
      const grant = live(stored.grantId);
      if (grant === null || stored.expiresAt <= clock())
        return Promise.resolve({ status: 'invalid' });
      const { redirectUri, codeChallenge } = stored.record;
      return Promise.resolve({ status: 'ok', grant: plain(grant), redirectUri, codeChallenge });
    },
    saveTokens(grantId, records) {
      if (live(grantId) === null) return Promise.resolve(false);
      add(grantId, records);
      return Promise.resolve(true);
    },
    rotateRefreshToken(hash, clientId, next): Promise<RotatedRefresh> {
      const stored = tokens.get(hash);
      if (stored?.kind !== 'refresh') return Promise.resolve({ status: 'invalid' });
      const grant = live(stored.grantId);
      if (grant === null || grant.clientId !== clientId)
        return Promise.resolve({ status: 'invalid' });
      if (stored.retired) {
        revoke(stored.grantId);
        return Promise.resolve({ status: 'reused' });
      }
      if (stored.expiresAt <= clock()) return Promise.resolve({ status: 'invalid' });
      stored.retired = true;
      add(stored.grantId, next);
      return Promise.resolve({ status: 'ok', grant: plain(grant) });
    },
    findAccessToken(hash): Promise<AccessLookup | null> {
      const stored = tokens.get(hash);
      if (stored?.kind !== 'access') return Promise.resolve(null);
      const grant = live(stored.grantId);
      const left = stored.expiresAt - clock();
      if (grant === null || left <= 0) return Promise.resolve(null);
      return Promise.resolve({ grant: plain(grant), expiresInSeconds: Math.floor(left / 1000) });
    },
    listGrants(userId) {
      const own = [...grants.values()].filter((grant) => grant.userId === userId && !grant.revoked);
      return Promise.resolve(own.reverse().map(plain));
    },
    revokeGrantForUser(userId, grantId) {
      const grant = live(grantId);
      if (grant?.userId !== userId) return Promise.resolve(false);
      revoke(grantId);
      return Promise.resolve(true);
    },
    revokeByToken(hash, clientId) {
      const stored = tokens.get(hash);
      const grant = stored === undefined ? null : live(stored.grantId);
      if (grant !== null && grant.clientId === clientId) revoke(grant.id);
      return Promise.resolve();
    },
  };
  /** Everything stored, as text: for checking that no secret is ever kept as it was handed out. */
  const dump = () =>
    JSON.stringify([...requests, ...grants, ...codes, ...tokens], (_key, value: unknown) =>
      value instanceof Map ? [...(value as Map<unknown, unknown>)] : value,
    );
  return { store, dump };
}
