/**
 * What the Claude connection's authorization server keeps (apps/web
 * src/features/mcp), behind the smallest interface its handlers need. Two
 * implementations pass one contract suite (test/support/oauth-contract.ts):
 * `oauthStore` here, on Postgres (migration 0014), and the app's in-memory
 * test double. Every method is one atomic step: in SQL, one statement or
 * one transaction, with its audit entry inside it.
 *
 * Secrets are never stored, only their SHA-256 in hex. Times are decided by
 * the store's own clock (`voxsol.clock()`), so callers pass lifetimes,
 * never instants. A grant is live while it is neither revoked nor past its
 * absolute lifetime; nothing issued under a grant that is not live works.
 */

export const OAUTH_SCOPES = ['read', 'propose'] as const;

/** How many requests one user may have waiting at once (the insert trigger in 0013). */
export const MAX_WAITING_REQUESTS = 5;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

/** An authorization request waiting for the user's decision. */
export interface PendingRequest {
  readonly clientId: string;
  /** The registered client's name, never the client's own claim. */
  readonly clientName: string;
  readonly redirectUri: string;
  /** The client's own `state`, returned with the code untouched; null when it sent none. */
  readonly state: string | null;
  readonly codeChallenge: string;
  readonly resource: string;
  /** What the consent screen may offer. */
  readonly offered: readonly OAuthScope[];
  /** Whether the client asked for more than it can be offered, so the screen can say so. */
  readonly downgraded: boolean;
}

/** A connection the user approved. */
export interface Grant {
  readonly id: string;
  /** Our user ID (`voxsol.users.id`), from the verified Privy token at consent. */
  readonly userId: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly scopes: readonly OAuthScope[];
  readonly resource: string;
  /** Milliseconds since the epoch, by the store's clock. */
  readonly createdAt: number;
  /** When it ends however often it is refreshed (the absolute lifetime). */
  readonly expiresAt: number;
}

/** A live, connected grant as "Connected apps" lists it. */
export interface ListedGrant extends Grant {
  /** When its first token exchange completed it. */
  readonly connectedAt: number;
  /** When an access token of it was last used on /mcp, to the minute; null if never. */
  readonly lastUsedAt: number | null;
}

/** An authorization code as stored: bound to its grant and to the request's PKCE and redirect. */
export interface CodeRecord {
  readonly hash: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly lifetimeSeconds: number;
}

export interface TokenRecord {
  readonly hash: string;
  readonly kind: 'access' | 'refresh';
  readonly lifetimeSeconds: number;
}

export type RedeemedCode =
  | {
      readonly status: 'ok';
      readonly grant: Grant;
      readonly redirectUri: string;
      readonly codeChallenge: string;
    }
  /** Seen before: the store has revoked its grant and every token it issued (RFC 6749 4.1.2). */
  | { readonly status: 'reused'; readonly grantId: string }
  /** Unknown, expired, or its grant no longer live. A known code is used up all the same. */
  | { readonly status: 'invalid' };

export type RotatedRefresh =
  | { readonly status: 'ok'; readonly grant: Grant }
  /** An already rotated token came back: the store has revoked the whole grant (OAuth 2.1 4.3.1). */
  | { readonly status: 'reused'; readonly grantId: string }
  | { readonly status: 'invalid' };

/** A live access token's grant, and how many seconds it has left. */
export interface AccessLookup {
  readonly grant: Grant;
  readonly expiresInSeconds: number;
}

export interface NewGrant {
  readonly userId: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly scopes: readonly OAuthScope[];
  readonly resource: string;
  readonly lifetimeSeconds: number;
}

/**
 * Who or what ended a connection, as the audit log and Connected apps say
 * it. `operator`: the owner ended every connection at once
 * (voxsol.revoke_all_oauth_grants).
 */
export type RevokedBy = 'user' | 'client' | 'replaced' | 'mismatch' | 'operator';

/** One of the user's connection events, from their audit chain, newest first. */
export type ConnectionEvent = {
  readonly grantId: string;
  readonly clientId: string;
  /** Milliseconds since the epoch, by the database's clock. */
  readonly at: number;
} & (
  | { readonly kind: 'connected'; readonly scopes: readonly OAuthScope[] }
  | { readonly kind: 'revoked'; readonly by: RevokedBy; readonly connected: boolean }
  | { readonly kind: 'reused'; readonly token: 'code' | 'refresh' }
);

export interface OAuthStore {
  /**
   * Keeps a request the signed-in user opened, under the hash of its handle,
   * for `lifetimeSeconds`; `too_many` when the user already has
   * MAX_WAITING_REQUESTS waiting. Nothing is stored before sign-in.
   */
  savePendingRequest(
    hash: string,
    request: PendingRequest,
    userId: string,
    lifetimeSeconds: number,
  ): Promise<'saved' | 'too_many'>;
  /** The user's own request, if unexpired and undecided; nobody else's. */
  readPendingRequest(hash: string, userId: string): Promise<PendingRequest | null>;
  /** Marks the user's claimed request decided and returns it: at most one decision per request. */
  takePendingRequest(hash: string, userId: string): Promise<PendingRequest | null>;
  /**
   * Stores an approved grant (the store picks its ID) and its one code. It
   * replaces nothing yet: that waits until it connects (saveTokens).
   */
  createGrant(grant: NewGrant, code: CodeRecord): Promise<Grant>;
  /** Uses a code up and returns what it was bound to; a second use revokes its grant. */
  redeemCode(hash: string): Promise<RedeemedCode>;
  /**
   * Adds tokens to a live grant; false when the grant is no longer live.
   * The first time, the grant connects: every other live grant of the
   * user's to the same client is revoked, and the change is audited.
   */
  saveTokens(grantId: string, tokens: readonly TokenRecord[]): Promise<boolean>;
  /** A code exchange that failed its checks: revokes the code's live grant, audited. */
  revokeForMismatch(grantId: string): Promise<void>;
  /**
   * Retires a live refresh token of this client and adds `next` to its
   * grant, in one step. A token already retired revokes the grant; one of
   * another client, or expired, is invalid and changes nothing.
   */
  rotateRefreshToken(
    hash: string,
    clientId: string,
    next: readonly TokenRecord[],
  ): Promise<RotatedRefresh>;
  /** A live access token's grant: unexpired, and the grant live. Notes the use. */
  findAccessToken(hash: string): Promise<AccessLookup | null>;
  /** The user's live, connected grants, newest first. */
  listGrants(userId: string): Promise<readonly ListedGrant[]>;
  /** The user's latest connection events (connect, revoke, reuse), newest first. */
  listConnectionEvents(userId: string, limit: number): Promise<readonly ConnectionEvent[]>;
  /** Revokes one of the user's live grants and every token it issued; false otherwise. */
  revokeGrantForUser(userId: string, grantId: string): Promise<boolean>;
  /** RFC 7009: revokes the grant of a token this client holds; anything else changes nothing. */
  revokeByToken(hash: string, clientId: string): Promise<void>;
}
