import 'server-only';
import { BETA_CLIENTS, registeredClient, type RegisteredClient } from './clients';
import type { McpConfig } from './config';
import { matchesRegisteredRedirect } from './redirect-uri';
import { grantableScopes, requestedScopes } from './scopes';
import { CHALLENGE_SHAPE } from './secrets';
import type { PendingRequest } from './store';

/**
 * One authorization request's checks, made twice: by /oauth/authorize on
 * the query Claude sent, and again by the consent page's first call on the
 * parameters the page read back from its URL fragment, which anyone can
 * write. Nothing is stored before the second check passes for a
 * signed-in user (consent-routes.ts).
 */
export type AuthorizationName =
  | 'response_type'
  | 'client_id'
  | 'redirect_uri'
  | 'scope'
  | 'state'
  | 'code_challenge'
  | 'code_challenge_method'
  | 'resource';
export type AuthorizationParams = Partial<Record<AuthorizationName, string>>;

/** What the consent page shows when there is no client to send the user back to. */
export type AuthorizePageError = 'invalid_request' | 'unknown_client' | 'invalid_redirect';

/** A request whose client, redirect and parameters all checked out. */
export interface CheckedAuthorization {
  readonly client: RegisteredClient;
  readonly redirectUri: string;
  readonly state: string | null;
  readonly codeChallenge: string;
  /** The scopes as the client asked for them, read generously (scopes.ts). */
  readonly scope: string | undefined;
}

export type AuthorizationCheck =
  | { readonly ok: true; readonly checked: CheckedAuthorization }
  /** Before the client and its redirect are known to belong together: never to the client. */
  | { readonly ok: false; readonly page: AuthorizePageError }
  /** After: back to the client's own, checked redirect URI. */
  | {
      readonly ok: false;
      readonly page: null;
      readonly error: string;
      readonly redirectUri: string;
      readonly state: string | null;
    };

/** The longest `state` carried back to the client. Claude's are far shorter. */
const MAX_STATE_LENGTH = 512;
/** RFC 6749 appendix A.5: `state` is visible ASCII and spaces only. */
const STATE_SHAPE = /^[\x20-\x7E]*$/;
/** Longer than any scope list this server knows; past it a request is refused. */
const MAX_SCOPE_LENGTH = 128;

/** The PKCE, resource, state and scope checks, once errors may go to the client. */
function requestProblem(params: AuthorizationParams, config: McpConfig): string | null {
  if (params.response_type !== 'code') return 'unsupported_response_type';
  if (params.code_challenge_method !== 'S256') return 'invalid_request';
  if (params.code_challenge === undefined || !CHALLENGE_SHAPE.test(params.code_challenge))
    return 'invalid_request';
  const state = params.state ?? '';
  if (state.length > MAX_STATE_LENGTH || !STATE_SHAPE.test(state)) return 'invalid_request';
  if ((params.scope ?? '').length > MAX_SCOPE_LENGTH) return 'invalid_scope';
  // RFC 8707: one resource only, this server's MCP endpoint. Absent means it.
  if (params.resource !== undefined && params.resource !== config.resource) return 'invalid_target';
  return null;
}

/**
 * Checks, in order: the client ID is exactly one of the registered clients
 * (clients.ts; nothing is fetched); the redirect URI is exactly one of that
 * client's. Only then may an error go back to the client: the response
 * type, PKCE with S256, `state`, the scope list's length and the resource.
 */
export function checkAuthorization(
  params: AuthorizationParams,
  config: McpConfig,
  clients: readonly RegisteredClient[] = BETA_CLIENTS,
): AuthorizationCheck {
  if (params.client_id === undefined || params.redirect_uri === undefined)
    return { ok: false, page: 'invalid_request' };
  const client = registeredClient(params.client_id, clients);
  if (client === null) return { ok: false, page: 'unknown_client' };
  const redirectUri = params.redirect_uri;
  if (!matchesRegisteredRedirect(redirectUri, client.redirectUris))
    return { ok: false, page: 'invalid_redirect' };
  const state = params.state ?? null;
  const error = requestProblem(params, config);
  if (error !== null) return { ok: false, page: null, error, redirectUri, state };
  const codeChallenge = params.code_challenge ?? '';
  return { ok: true, checked: { client, redirectUri, state, codeChallenge, scope: params.scope } };
}

/**
 * The checked parameters for the consent page, in its URL fragment, which
 * browsers never send to a server, so they stay out of request logs. The
 * page sends them back for the second check; it shows none of them.
 */
export function consentFragment(checked: CheckedAuthorization): string {
  const fields: Record<string, string> = {
    client_id: checked.client.clientId,
    redirect_uri: checked.redirectUri,
    code_challenge: checked.codeChallenge,
  };
  if (checked.scope !== undefined) fields.scope = checked.scope;
  if (checked.state !== null) fields.state = checked.state;
  return new URLSearchParams(fields).toString();
}

/** The request as the store keeps it: the client's registered name, and what may be offered. */
export function pendingRequestOf(checked: CheckedAuthorization, config: McpConfig): PendingRequest {
  const requested = requestedScopes(checked.scope);
  // Up to the client's ceiling, and only what some tool serves today.
  const offered = grantableScopes(requested, checked.client.maxScope).filter((scope) =>
    config.scopes.includes(scope),
  );
  return {
    clientId: checked.client.clientId,
    clientName: checked.client.name,
    redirectUri: checked.redirectUri,
    state: checked.state,
    codeChallenge: checked.codeChallenge,
    resource: config.resource,
    offered,
    downgraded: offered.length < requested.length,
  };
}
