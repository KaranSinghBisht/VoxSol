import 'server-only';
import type { Scope } from './scopes';

/**
 * What the authorization server keeps, behind the smallest interface its
 * handlers need. The tests use an in-memory copy (test/memory-store.ts); the
 * live one is SQL in `@voxsol/db` (README, "Draft SQL"), and must pass the
 * same contract suite (test/store-contract.ts) unchanged. Every method is
 * one atomic step: in SQL, one statement or one transaction.
 *
 * Secrets are never stored, only their SHA-256 (secrets.ts). Times are
 * decided by the store's own clock (in SQL, `voxsol.clock()`, as everywhere
 * in `@voxsol/db`), so callers pass lifetimes, never instants.
 *
 * A grant is live while it is neither revoked nor past its absolute
 * lifetime. Nothing issued under a grant that is not live works.
 */

/** An authorization request waiting for the user's decision. */
export interface PendingRequest {
  readonly clientId: string;
  /** The registered client's name (clients.ts), never the client's own claim. */
  readonly clientName: string;
  readonly redirectUri: string;
  /** The client's own `state`, returned with the code untouched; null when it sent none. */
  readonly state: string | null;
  readonly codeChallenge: string;
  readonly resource: string;
  /** What the consent screen may offer (scopes.ts `grantableScopes`). */
  readonly offered: readonly Scope[];
  /** Whether the client asked for more than it can be offered, so the screen can say so. */
  readonly downgraded: boolean;
}

/** A connection the user approved: one "Connected apps" entry. */
export interface Grant {
  readonly id: string;
  /** Our user ID (`voxsol.users.id`), from the verified Privy token at consent. */
  readonly userId: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly scopes: readonly Scope[];
  readonly resource: string;
  /** Milliseconds since the epoch, by the store's clock. */
  readonly createdAt: number;
  /** When it ends however often it is refreshed (the absolute lifetime). */
  readonly expiresAt: number;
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
  readonly scopes: readonly Scope[];
  readonly resource: string;
  readonly lifetimeSeconds: number;
}

export interface OAuthStore {
  /** Keeps a request under the hash of its handle, for `lifetimeSeconds`. */
  savePendingRequest(hash: string, request: PendingRequest, lifetimeSeconds: number): Promise<void>;
  /**
   * The request, if unexpired and either unclaimed (it becomes this user's)
   * or already this user's: the first signed-in user to open the consent
   * link owns it, and nobody else can see or decide it.
   */
  claimPendingRequest(hash: string, userId: string): Promise<PendingRequest | null>;
  /** Removes and returns the user's claimed request: at most one decision per request. */
  takePendingRequest(hash: string, userId: string): Promise<PendingRequest | null>;
  /**
   * Stores an approved grant (the store picks its ID) and its one code,
   * and revokes the user's earlier live grants to the same client: a new
   * consent replaces the old one.
   */
  createGrant(grant: NewGrant, code: CodeRecord): Promise<Grant>;
  /** Uses a code up and returns what it was bound to; a second use revokes its grant. */
  redeemCode(hash: string): Promise<RedeemedCode>;
  /** Adds tokens to a live grant; false when the grant is no longer live. */
  saveTokens(grantId: string, tokens: readonly TokenRecord[]): Promise<boolean>;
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
  /** A live access token's grant: unexpired, and the grant live. */
  findAccessToken(hash: string): Promise<AccessLookup | null>;
  /** The user's live grants, newest first. */
  listGrants(userId: string): Promise<readonly Grant[]>;
  /** Revokes one of the user's live grants and every token it issued; false otherwise. */
  revokeGrantForUser(userId: string, grantId: string): Promise<boolean>;
  /** RFC 7009: revokes the grant of a token this client holds; anything else changes nothing. */
  revokeByToken(hash: string, clientId: string): Promise<void>;
}
