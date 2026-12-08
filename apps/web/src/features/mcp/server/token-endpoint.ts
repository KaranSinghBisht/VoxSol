import 'server-only';
import { logServerWarning, type ServerLog } from '@/observability/server-log';
import type { McpConfig } from './config';
import { FORM_DEADLINE_MS, oauthError, oauthJson, readOAuthForm } from './oauth-form';
import { scopeString } from './scopes';
import { hasSecretShape, newSecret, secretHash, verifierMatches } from './secrets';
import type { Grant, OAuthStore, TokenRecord } from './store';

export interface TokenDeps {
  readonly config: McpConfig;
  readonly store: OAuthStore;
  /** When reading the body gives up; FORM_DEADLINE_MS from the call by default. */
  readonly deadline?: () => AbortSignal;
  /**
   * Signs that a code or refresh token is in two hands: a fixed event and
   * the grant's ID, never a token. Defaults to the server's warning log.
   * The store writes the audit entry (mcp_reuse, mcp_revoke) itself, in
   * the transaction that revokes the grant.
   */
  readonly log?: ServerLog;
}

type Form = Readonly<Record<string, string>>;

/** A fresh access and refresh token, and what the store keeps of them. */
function freshTokens(config: McpConfig) {
  const access = newSecret('access');
  const refresh = newSecret('refresh');
  const { accessTokenSeconds, refreshTokenSeconds } = config.lifetimes;
  const records: TokenRecord[] = [
    { hash: secretHash(access), kind: 'access', lifetimeSeconds: accessTokenSeconds },
    { hash: secretHash(refresh), kind: 'refresh', lifetimeSeconds: refreshTokenSeconds },
  ];
  return { access, refresh, records };
}

/** RFC 6749 section 5.1: the tokens, their type, the access token's life and the granted scopes. */
function tokenResponse(
  config: McpConfig,
  grant: Grant,
  tokens: { readonly access: string; readonly refresh: string },
): Response {
  return oauthJson({
    access_token: tokens.access,
    token_type: 'Bearer',
    expires_in: config.lifetimes.accessTokenSeconds,
    refresh_token: tokens.refresh,
    scope: scopeString(grant.scopes),
  });
}

function logOf(deps: TokenDeps): ServerLog {
  return deps.log ?? logServerWarning;
}

/** RFC 8707: the resource, when sent, must be this server's MCP endpoint, exactly. */
function wrongResource(form: Form, config: McpConfig): boolean {
  return form.resource !== undefined && form.resource !== config.resource;
}

/**
 * grant_type=authorization_code. The code is used up first, whatever
 * follows, so a guessed verifier gets one try. Then everything it was
 * bound to must match: the client, the exact redirect URI, the PKCE
 * verifier and the resource. Any mismatch revokes the grant the code made,
 * so an intercepted code (or a mix-up between servers) leaves nothing
 * behind. A code seen twice revokes its grant and every token it issued.
 * Only an exchange that passes every check completes the connection
 * (saveTokens), and only then does it replace the user's earlier one.
 */
async function exchangeCode(form: Form, deps: TokenDeps): Promise<Response> {
  const { code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier } = form;
  if (code === undefined || clientId === undefined || redirectUri === undefined)
    return oauthError('invalid_request');
  if (verifier === undefined) return oauthError('invalid_request');
  if (!hasSecretShape(code, 'code')) return oauthError('invalid_grant');
  const redeemed = await deps.store.redeemCode(secretHash(code));
  if (redeemed.status === 'reused') logOf(deps)('mcp.code_reused', { grantId: redeemed.grantId });
  if (redeemed.status !== 'ok') return oauthError('invalid_grant');
  const { grant } = redeemed;
  const bound =
    grant.clientId === clientId &&
    redeemed.redirectUri === redirectUri &&
    verifierMatches(verifier, redeemed.codeChallenge);
  if (!bound || wrongResource(form, deps.config)) {
    await deps.store.revokeForMismatch(grant.id);
    logOf(deps)('mcp.code_mismatch', { grantId: grant.id });
    return oauthError(bound ? 'invalid_target' : 'invalid_grant');
  }
  const tokens = freshTokens(deps.config);
  if (!(await deps.store.saveTokens(grant.id, tokens.records))) return oauthError('invalid_grant');
  return tokenResponse(deps.config, grant, tokens);
}

/**
 * grant_type=refresh_token. Rotation (OAuth 2.1 section 4.3.1, and Claude's
 * own requirement for public clients): each refresh token works once, and
 * its answer carries the next one. One that comes back after it was rotated
 * means two parties hold it, so the whole grant is revoked and the user
 * reconnects. A `scope` parameter is ignored: the grant's scopes are issued.
 */
async function refresh(form: Form, deps: TokenDeps): Promise<Response> {
  const { refresh_token: token, client_id: clientId } = form;
  if (token === undefined || clientId === undefined) return oauthError('invalid_request');
  if (wrongResource(form, deps.config)) return oauthError('invalid_target');
  if (!hasSecretShape(token, 'refresh')) return oauthError('invalid_grant');
  const tokens = freshTokens(deps.config);
  const rotated = await deps.store.rotateRefreshToken(secretHash(token), clientId, tokens.records);
  if (rotated.status === 'reused') logOf(deps)('mcp.refresh_reused', { grantId: rotated.grantId });
  if (rotated.status !== 'ok') return oauthError('invalid_grant');
  return tokenResponse(deps.config, rotated.grant, tokens);
}

/**
 * POST /oauth/token, for public clients (`token_endpoint_auth_method`
 * `none`, as Claude's documents declare). Answers in JSON, never cached,
 * with OAuth's fixed error codes and nothing else: `invalid_grant` for any
 * code or refresh token that doesn't check out, which is what Claude
 * expects before it asks the user to reconnect.
 */
export async function tokenEndpoint(request: Request, deps: TokenDeps): Promise<Response> {
  const deadline = (deps.deadline ?? (() => AbortSignal.timeout(FORM_DEADLINE_MS)))();
  const form = await readOAuthForm(request, deadline);
  if (form === null) return oauthError('invalid_request');
  if (form.grant_type === 'authorization_code') return exchangeCode(form, deps);
  if (form.grant_type === 'refresh_token') return refresh(form, deps);
  return oauthError(form.grant_type === undefined ? 'invalid_request' : 'unsupported_grant_type');
}
