import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import type { AuthorizeDeps } from '../authorize';
import type { RegisteredClient } from '../clients';
import { mcpEndpoint } from '../mcp-endpoint';
import type { Scope } from '../scopes';
import { newSecret, secretHash } from '../secrets';
import type { OAuthStore } from '../store';
import { tokenEndpoint, type TokenDeps } from '../token-endpoint';
import { memoryStore } from './memory-store';
import { CLAUDE, CONFIG, formPost, pkce, testClock } from './support';
import { testToolDeps } from './tool-deps';

/** A client as the tests drive it: its ID and the redirect it uses. */
export interface TestClient {
  readonly clientId: string;
  readonly redirectUri: string;
}

/**
 * The authorization server and the MCP endpoint over one in-memory store
 * and a hand-moved clock; the beta's registered clients unless given others.
 */
export function oauthParts(clients?: readonly RegisteredClient[]) {
  const clock = testClock();
  const { store, dump } = memoryStore(clock.now);
  const log = vi.fn<ServerLog>();
  const tokenLog = vi.fn<ServerLog>();
  const authorizeDeps: AuthorizeDeps = {
    config: CONFIG,
    store,
    ...(clients === undefined ? {} : { clients }),
  };
  const tokenDeps: TokenDeps = { config: CONFIG, store, log: tokenLog };
  const budget = vi.fn(() => ({ ok: true as const }));
  const toolDeps = testToolDeps();
  const mcp = mcpEndpoint({ config: CONFIG, store, now: clock.now, budget, log, toolDeps });
  return { clock, store, dump, authorizeDeps, tokenDeps, mcp, budget, log, tokenLog, toolDeps };
}

export type OAuthParts = ReturnType<typeof oauthParts>;

/** Claude's authorization request; `extra` overrides a parameter, or drops it when undefined. */
export function authorizeRequest(
  client: TestClient,
  challenge: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): Request {
  const url = new URL(CONFIG.endpoints.authorize);
  const fields: Record<string, string | undefined> = {
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: CONFIG.resource,
    scope: 'read propose',
    state: 'claude-state-1',
    ...extra,
  };
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return new Request(url);
}

/** A grant and its code, stored as an approved consent stores them, without the consent route. */
export async function approvedCode(
  store: OAuthStore,
  client: TestClient,
  challenge: string,
  scopes: readonly Scope[] = ['read', 'propose'],
  userId: string = randomUUID(),
) {
  const code = newSecret('code');
  const grant = await store.createGrant(
    {
      userId,
      clientId: client.clientId,
      clientName: 'Claude',
      redirectUri: client.redirectUri,
      scopes,
      resource: CONFIG.resource,
      lifetimeSeconds: CONFIG.lifetimes.grantSeconds,
    },
    {
      hash: secretHash(code),
      redirectUri: client.redirectUri,
      codeChallenge: challenge,
      lifetimeSeconds: CONFIG.lifetimes.codeSeconds,
    },
  );
  return { code, grant };
}

/** The code exchange as Claude's servers send it. */
export function exchangeRequest(
  client: TestClient,
  code: string,
  verifier: string,
  extra: Readonly<Record<string, string>> = {},
): Request {
  return formPost(CONFIG.endpoints.token, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: client.redirectUri,
    code_verifier: verifier,
    client_id: client.clientId,
    resource: CONFIG.resource,
    ...extra,
  });
}

export function refreshRequest(client: TestClient, refreshToken: string): Request {
  return formPost(CONFIG.endpoints.token, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: client.clientId,
    resource: CONFIG.resource,
  });
}

export interface IssuedTokens {
  readonly access_token: string;
  readonly refresh_token: string;
  readonly expires_in: number;
  readonly scope: string;
  readonly token_type: string;
}

/** A token response's body, after checking it is a 200. */
export async function issued(response: Response): Promise<IssuedTokens> {
  expect(response.status).toBe(200);
  return (await response.json()) as IssuedTokens;
}

/** A connected client: a grant and its first tokens, by way of the real token endpoint. */
export async function connected(
  parts: Pick<OAuthParts, 'store'>,
  client: TestClient = CLAUDE,
  scopes?: readonly Scope[],
) {
  const { verifier, challenge } = pkce();
  const { code, grant } = await approvedCode(parts.store, client, challenge, scopes);
  const tokenDeps: TokenDeps = { config: CONFIG, store: parts.store, log: vi.fn<ServerLog>() };
  const tokens = await issued(
    await tokenEndpoint(exchangeRequest(client, code, verifier), tokenDeps),
  );
  return { grant, tokens };
}
