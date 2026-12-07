import 'server-only';
import { BETA_CLIENTS, registeredClient, type RegisteredClient } from './clients';
import type { McpConfig } from './config';
import { matchesRegisteredRedirect } from './redirect-uri';
import { grantableScopes, requestedScopes } from './scopes';
import { CHALLENGE_SHAPE, newSecret, secretHash } from './secrets';
import type { OAuthStore } from './store';

export interface AuthorizeDeps {
  readonly config: McpConfig;
  readonly store: OAuthStore;
  /** Who may connect; BETA_CLIENTS unless a test says otherwise. */
  readonly clients?: readonly RegisteredClient[];
}

/** What the consent page shows when there is no client to send the user back to. */
export type AuthorizePageError = 'invalid_request' | 'unknown_client' | 'invalid_redirect';

/** The longest `state` carried back to the client. Claude's are far shorter. */
const MAX_STATE_LENGTH = 512;
type Name =
  | 'response_type'
  | 'client_id'
  | 'redirect_uri'
  | 'scope'
  | 'state'
  | 'code_challenge'
  | 'code_challenge_method'
  | 'resource';
type Query = Partial<Record<Name, string>>;

const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: location } });
}

/** The query, each name at most once (RFC 6749 section 3.1); null for a repeated one. */
function readQuery(url: URL): Query | null {
  const query: Record<string, string> = {};
  for (const [name, value] of url.searchParams) {
    if (Object.hasOwn(query, name)) return null;
    query[name] = value;
  }
  return query;
}

/**
 * Our own consent page with an error and no request: for every failure
 * before the client and its redirect URI are known to belong together, so
 * an unknown client can never use us to redirect anyone anywhere (RFC 6749
 * 4.1.2.1; the Client ID Metadata Document draft, section 6.1).
 */
export function pageError(config: McpConfig, error: AuthorizePageError): Response {
  return redirect(`${config.endpoints.consent}?error=${error}`);
}

/** An error sent back to the client's own, checked redirect URI, with `state` and `iss` (RFC 9207). */
export function clientError(
  config: McpConfig,
  redirectUri: string,
  error: string,
  state: string | null,
): Response {
  const url = new URL(redirectUri);
  url.searchParams.set('error', error);
  if (state !== null) url.searchParams.set('state', state);
  url.searchParams.set('iss', config.issuer);
  return redirect(url.href);
}

/** The PKCE, resource and state checks, once errors may go to the client: an error code or null. */
function requestProblem(query: Query, config: McpConfig): string | null {
  if (query.response_type !== 'code') return 'unsupported_response_type';
  if (query.code_challenge_method !== 'S256') return 'invalid_request';
  if (query.code_challenge === undefined || !CHALLENGE_SHAPE.test(query.code_challenge))
    return 'invalid_request';
  if ((query.state ?? '').length > MAX_STATE_LENGTH) return 'invalid_request';
  // RFC 8707: one resource only, this server's MCP endpoint. Absent means it.
  if (query.resource !== undefined && query.resource !== config.resource) return 'invalid_target';
  return null;
}

/**
 * GET /oauth/authorize. Checks, in order: each parameter at most once; the
 * client ID is exactly one of the registered clients (clients.ts; nothing
 * is fetched); the redirect URI is exactly one of that client's. Only then
 * may an error go back to the client: the response type, PKCE with S256,
 * `state`'s length, and the resource. A request that passes is stored (for
 * ten minutes, under the hash of a random handle) with the scopes the
 * consent screen may offer, and the browser goes to the consent page with
 * the handle in the fragment, which no server or log ever sees. Nothing
 * about the user is known or needed yet: the consent page signs them in
 * with Privy.
 */
export async function authorize(request: Request, deps: AuthorizeDeps): Promise<Response> {
  const { config } = deps;
  const query = readQuery(new URL(request.url));
  if (query?.client_id === undefined || query.redirect_uri === undefined)
    return pageError(config, 'invalid_request');
  const client = registeredClient(query.client_id, deps.clients ?? BETA_CLIENTS);
  if (client === null) return pageError(config, 'unknown_client');
  const redirectUri = query.redirect_uri;
  if (!matchesRegisteredRedirect(redirectUri, client.redirectUris))
    return pageError(config, 'invalid_redirect');
  const state = query.state ?? null;
  const problem = requestProblem(query, config);
  if (problem !== null) return clientError(config, redirectUri, problem, state);
  const requested = requestedScopes(query.scope);
  const offered = grantableScopes(requested, client.maxScope);
  const handle = newSecret('request');
  await deps.store.savePendingRequest(
    secretHash(handle),
    {
      clientId: client.clientId,
      clientName: client.name,
      redirectUri,
      state,
      codeChallenge: query.code_challenge ?? '',
      resource: config.resource,
      offered,
      downgraded: offered.length < requested.length,
    },
    config.lifetimes.requestSeconds,
  );
  return redirect(`${config.endpoints.consent}#request=${handle}`);
}
