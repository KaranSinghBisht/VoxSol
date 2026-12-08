import { createHash, randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import type {
  NewGrant,
  OAuthScope,
  OAuthStore,
  PendingRequest,
  TokenRecord,
} from '../../src/oauth/oauth-types.ts';

/** A store to test, a way to make time pass for it, and a way to make users. */
export interface StoreUnderTest {
  readonly store: OAuthStore;
  readonly advance: (seconds: number) => Promise<void> | void;
  readonly newUser: () => Promise<string>;
}

export const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
export const OTHER_CLIENT = 'https://claude.ai/oauth/claude-code-client-metadata';
export const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const RESOURCE = 'https://voxsol.app/mcp';
export const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

export const REQUEST: PendingRequest = {
  clientId: CLIENT,
  clientName: 'Claude',
  redirectUri: REDIRECT,
  state: 'state',
  codeChallenge: CHALLENGE,
  resource: RESOURCE,
  offered: ['read', 'propose'],
  downgraded: false,
};

export function grantOf(
  userId: string,
  clientId = CLIENT,
  scopes: readonly OAuthScope[] = ['read'],
): NewGrant {
  return {
    userId,
    clientId,
    clientName: 'Claude',
    redirectUri: REDIRECT,
    scopes,
    resource: RESOURCE,
    lifetimeSeconds: 90 * 24 * 3600,
  };
}

/** A stored secret: the SHA-256 of 32 random bytes, in hex, as the app hashes its secrets. */
export function randomHash(): string {
  return createHash('sha256').update(randomBytes(32)).digest('hex');
}

/** A fresh access and refresh token, as the stores receive them. */
export function pair() {
  const access = randomHash();
  const refresh = randomHash();
  const records: TokenRecord[] = [
    { hash: access, kind: 'access', lifetimeSeconds: 600 },
    { hash: refresh, kind: 'refresh', lifetimeSeconds: 30 * 24 * 3600 },
  ];
  return { access, refresh, records };
}

/** A grant and its code, approved but not yet exchanged. */
export async function approvedGrant(subject: StoreUnderTest, userId: string, clientId = CLIENT) {
  const code = randomHash();
  const grant = await subject.store.createGrant(grantOf(userId, clientId), {
    hash: code,
    redirectUri: REDIRECT,
    codeChallenge: CHALLENGE,
    lifetimeSeconds: 60,
  });
  return { grant, code };
}

/** A grant with its first tokens, as the code exchange leaves it. */
export async function connectedGrant(subject: StoreUnderTest, userId: string, clientId = CLIENT) {
  const { grant, code } = await approvedGrant(subject, userId, clientId);
  const tokens = pair();
  expect(await subject.store.redeemCode(code)).toMatchObject({ status: 'ok' });
  expect(await subject.store.saveTokens(grant.id, tokens.records)).toBe(true);
  return { grant, tokens, code };
}
