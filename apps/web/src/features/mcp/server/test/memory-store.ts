import { randomUUID } from 'node:crypto';
import { MAX_WAITING_REQUESTS } from '@voxsol/db';
import type {
  AccessLookup,
  CodeRecord,
  ConnectionEvent,
  Grant,
  ListedGrant,
  OAuthStore,
  PendingRequest,
  RedeemedCode,
  RevokedBy,
  RotatedRefresh,
  TokenRecord,
} from '../store';

interface StoredRequest {
  readonly request: PendingRequest;
  readonly expiresAt: number;
  readonly userId: string;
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

type StoredGrant = Grant & {
  revoked: boolean;
  connectedAt: number | null;
  lastUsedAt: number | null;
};

const plain = (grant: Grant): Grant => ({
  id: grant.id,
  userId: grant.userId,
  clientId: grant.clientId,
  clientName: grant.clientName,
  redirectUri: grant.redirectUri,
  scopes: grant.scopes,
  resource: grant.resource,
  createdAt: grant.createdAt,
  expiresAt: grant.expiresAt,
});

/** The grants and their history, with the steps every part shares. */
function grantBook(clock: () => number) {
  const grants = new Map<string, StoredGrant>();
  const events: { readonly userId: string; readonly event: ConnectionEvent }[] = [];
  const live = (grantId: string): StoredGrant | null => {
    const grant = grants.get(grantId);
    return grant !== undefined && !grant.revoked && grant.expiresAt > clock() ? grant : null;
  };
  const note = (grant: Grant, event: ConnectionEvent) => {
    events.push({ userId: grant.userId, event });
  };
  const base = (grant: Grant) => ({ grantId: grant.id, clientId: grant.clientId, at: clock() });
  /** Revokes a live grant and records why, as the Postgres store audits it. */
  const revoke = (grant: StoredGrant, by: RevokedBy | 'code' | 'refresh') => {
    grant.revoked = true;
    if (by === 'code' || by === 'refresh')
      note(grant, { ...base(grant), kind: 'reused', token: by });
    else
      note(grant, { ...base(grant), kind: 'revoked', by, connected: grant.connectedAt !== null });
  };
  return { grants, events, live, note, base, revoke };
}

/**
 * The store's contract in memory, for tests: what migration 0013 and
 * `oauthStore` in `@voxsol/db` do, with the clock injected. Each method
 * runs to completion without awaiting anything, so each is atomic in a
 * single-threaded test. It passes the same contract suite as the Postgres
 * store (memory-store.test.ts); the races only Postgres can run are in
 * `@voxsol/db`'s integration tests.
 */
export function memoryStore(clock: () => number) {
  const requests = new Map<string, StoredRequest>();
  const codes = new Map<string, StoredCode>();
  const tokens = new Map<string, StoredToken>();
  const book = grantBook(clock);
  const { grants, live, revoke } = book;
  const add = (grantId: string, records: readonly TokenRecord[]) => {
    for (const { hash, kind, lifetimeSeconds } of records) {
      const expiresAt = clock() + lifetimeSeconds * 1000;
      tokens.set(hash, { kind, grantId, expiresAt, retired: false });
    }
  };
  /** The first exchange: every other live grant of the user's to this client ends. */
  const connect = (grant: StoredGrant) => {
    for (const other of grants.values()) {
      const same = other.userId === grant.userId && other.clientId === grant.clientId;
      if (same && other.id !== grant.id && live(other.id) !== null) revoke(other, 'replaced');
    }
    grant.connectedAt = clock();
    book.note(grant, { ...book.base(grant), kind: 'connected', scopes: grant.scopes });
  };

  const waiting = (userId: string) =>
    [...requests.values()].filter(
      (stored) => stored.userId === userId && stored.expiresAt > clock(),
    ).length;
  const ownLive = (hash: string, userId: string) => {
    const stored = requests.get(hash);
    return stored !== undefined && stored.expiresAt > clock() && stored.userId === userId
      ? stored
      : null;
  };

  const requestsPart: Pick<
    OAuthStore,
    'savePendingRequest' | 'readPendingRequest' | 'takePendingRequest'
  > = {
    savePendingRequest(hash, request, userId, lifetimeSeconds) {
      if (waiting(userId) >= MAX_WAITING_REQUESTS) return Promise.resolve('too_many');
      requests.set(hash, { request, expiresAt: clock() + lifetimeSeconds * 1000, userId });
      return Promise.resolve('saved');
    },
    readPendingRequest(hash, userId) {
      return Promise.resolve(ownLive(hash, userId)?.request ?? null);
    },
    takePendingRequest(hash, userId) {
      const stored = ownLive(hash, userId);
      if (stored === null) return Promise.resolve(null);
      requests.delete(hash);
      return Promise.resolve(stored.request);
    },
  };

  const grantsPart: Pick<
    OAuthStore,
    'createGrant' | 'redeemCode' | 'saveTokens' | 'revokeForMismatch'
  > = {
    createGrant({ lifetimeSeconds, ...grant }, code) {
      const now = clock();
      const created: StoredGrant = {
        ...grant,
        id: randomUUID(),
        createdAt: now,
        expiresAt: now + lifetimeSeconds * 1000,
        revoked: false,
        connectedAt: null,
        lastUsedAt: null,
      };
      grants.set(created.id, created);
      const expiresAt = now + code.lifetimeSeconds * 1000;
      codes.set(code.hash, { record: code, grantId: created.id, expiresAt, used: false });
      return Promise.resolve(plain(created));
    },
    redeemCode(hash): Promise<RedeemedCode> {
      const stored = codes.get(hash);
      if (stored === undefined) return Promise.resolve({ status: 'invalid' });
      const grant = live(stored.grantId);
      if (stored.used) {
        if (grant !== null) revoke(grant, 'code');
        return Promise.resolve({ status: 'reused', grantId: stored.grantId });
      }
      stored.used = true;
      if (grant === null || stored.expiresAt <= clock())
        return Promise.resolve({ status: 'invalid' });
      const { redirectUri, codeChallenge } = stored.record;
      return Promise.resolve({ status: 'ok', grant: plain(grant), redirectUri, codeChallenge });
    },
    saveTokens(grantId, records) {
      const grant = live(grantId);
      if (grant === null) return Promise.resolve(false);
      if (grant.connectedAt === null) connect(grant);
      add(grantId, records);
      return Promise.resolve(true);
    },
    revokeForMismatch(grantId) {
      const grant = live(grantId);
      if (grant !== null) revoke(grant, 'mismatch');
      return Promise.resolve();
    },
  };

  const tokensPart: Pick<OAuthStore, 'rotateRefreshToken' | 'findAccessToken' | 'revokeByToken'> = {
    rotateRefreshToken(hash, clientId, next): Promise<RotatedRefresh> {
      const stored = tokens.get(hash);
      if (stored?.kind !== 'refresh') return Promise.resolve({ status: 'invalid' });
      const grant = live(stored.grantId);
      if (grant === null || grant.clientId !== clientId)
        return Promise.resolve({ status: 'invalid' });
      if (stored.retired) {
        revoke(grant, 'refresh');
        return Promise.resolve({ status: 'reused', grantId: stored.grantId });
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
      grant.lastUsedAt = clock();
      return Promise.resolve({ grant: plain(grant), expiresInSeconds: Math.floor(left / 1000) });
    },
    revokeByToken(hash, clientId) {
      const stored = tokens.get(hash);
      const grant = stored === undefined ? null : live(stored.grantId);
      if (grant !== null && grant.clientId === clientId) revoke(grant, 'client');
      return Promise.resolve();
    },
  };

  const appsPart: Pick<OAuthStore, 'listGrants' | 'revokeGrantForUser' | 'listConnectionEvents'> = {
    listGrants(userId) {
      const own = [...grants.values()].filter(
        (grant) => grant.userId === userId && grant.connectedAt !== null && live(grant.id) !== null,
      );
      const listed = own.reverse().map((grant): ListedGrant => ({
        ...plain(grant),
        connectedAt: grant.connectedAt ?? grant.createdAt,
        lastUsedAt: grant.lastUsedAt,
      }));
      return Promise.resolve(listed);
    },
    revokeGrantForUser(userId, grantId) {
      const grant = live(grantId);
      if (grant?.userId !== userId) return Promise.resolve(false);
      revoke(grant, 'user');
      return Promise.resolve(true);
    },
    listConnectionEvents(userId, limit) {
      const own = book.events.filter((noted) => noted.userId === userId).reverse();
      return Promise.resolve(own.slice(0, limit).map((noted) => noted.event));
    },
  };

  const store: OAuthStore = { ...requestsPart, ...grantsPart, ...tokensPart, ...appsPart };
  /** Everything stored, as text: for checking that no secret is ever kept as it was handed out. */
  const dump = () =>
    JSON.stringify([...requests, ...grants, ...codes, ...tokens], (_key, value: unknown) =>
      value instanceof Map ? [...(value as Map<unknown, unknown>)] : value,
    );
  return { store, dump };
}
