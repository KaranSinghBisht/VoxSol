import 'server-only';
import type { AuthInfo } from '@modelcontextprotocol/server';
import type { McpConfig } from './config';
import { scopeString } from './scopes';
import { hasSecretShape, secretHash } from './secrets';
import type { OAuthStore } from './store';

export interface BearerDeps {
  readonly config: McpConfig;
  readonly store: OAuthStore;
  /** The server's clock in milliseconds, for `expiresAt` only: the store decides expiry. */
  readonly now?: () => number;
}

/** RFC 6750: "Bearer", one or more spaces, one b64token. */
const BEARER_HEADER = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

export type McpAuth =
  | { readonly ok: true; readonly authInfo: AuthInfo; readonly userId: string }
  | { readonly ok: false; readonly response: Response };

/**
 * The 401 that starts Claude's sign-in (RFC 9728 section 5.1, RFC 6750
 * section 3): where our resource metadata is, and the scopes to ask for,
 * with `error="invalid_token"` only when a token came and failed. Claude
 * asks for the challenge's scopes: the ones this server serves today
 * (config.scopes), so nobody is asked to approve what no tool does.
 */
export function challenge(config: McpConfig, failed: boolean): Response {
  const parts = [
    ...(failed ? ['error="invalid_token"'] : []),
    `resource_metadata="${config.endpoints.resourceMetadata}"`,
    `scope="${scopeString(config.scopes)}"`,
  ];
  return Response.json(
    { error: failed ? 'invalid_token' : 'unauthorized' },
    {
      status: 401,
      headers: { 'Cache-Control': 'no-store', 'WWW-Authenticate': `Bearer ${parts.join(', ')}` },
    },
  );
}

/**
 * Checks the bearer token on a request to /mcp: one of our access tokens
 * by shape (so a Privy token, or any JWT, is refused before any lookup),
 * found by its hash, unexpired, its grant not revoked, and issued for this
 * exact resource. Every failure is the same 401; which check failed is
 * never said.
 */
export async function authenticateMcp(request: Request, deps: BearerDeps): Promise<McpAuth> {
  const header = request.headers.get('authorization');
  if (header === null) return { ok: false, response: challenge(deps.config, false) };
  const token = BEARER_HEADER.exec(header)?.[1];
  if (token === undefined || !hasSecretShape(token, 'access')) {
    return { ok: false, response: challenge(deps.config, true) };
  }
  const found = await deps.store.findAccessToken(secretHash(token));
  if (found?.grant.resource !== deps.config.resource) {
    return { ok: false, response: challenge(deps.config, true) };
  }
  const { grant, expiresInSeconds } = found;
  const nowSeconds = Math.floor((deps.now ?? Date.now)() / 1000);
  return {
    ok: true,
    userId: grant.userId,
    authInfo: {
      // The SDK's handlers never need the token itself, so it stays here.
      token: '',
      clientId: grant.clientId,
      scopes: [...grant.scopes],
      expiresAt: nowSeconds + expiresInSeconds,
      resource: new URL(grant.resource),
      // Where a 403 insufficient_scope from the SDK points (tools/registry.ts).
      resourceMetadataUrl: deps.config.endpoints.resourceMetadata,
      extra: { userId: grant.userId, grantId: grant.id },
    },
  };
}
