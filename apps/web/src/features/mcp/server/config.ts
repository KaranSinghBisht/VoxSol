import 'server-only';
import type { Scope } from './scopes';

/**
 * Where the Claude connection lives and how long each of its secrets lasts.
 * Everything is derived from one origin, the site's own (`https://voxsol.app`
 * in production), which is both the OAuth issuer and the host of the MCP
 * endpoint. The live route must pass `siteOrigins(env)` (server/route-origin.ts)
 * and refuse to serve unless it names exactly one origin, so a preview (two
 * origins) never mints tokens.
 */
export interface McpConfig {
  /** The OAuth issuer: the site's origin, no path, no trailing slash. */
  readonly issuer: string;
  /** The MCP endpoint's URL: the one audience every access token names (RFC 8707). */
  readonly resource: string;
  readonly endpoints: {
    readonly authorize: string;
    readonly token: string;
    readonly revoke: string;
    /**
     * The app page that shows the consent screen. The request's handle
     * travels in the fragment (`#request=`), which browsers never send to a
     * server, so it stays out of request logs; the page posts it to the API.
     */
    readonly consent: string;
    /** RFC 9728 metadata, path-aware: /.well-known/oauth-protected-resource/mcp. */
    readonly resourceMetadata: string;
  };
  /**
   * The scopes this server serves: those some tool needs (tools/registry.ts,
   * `servedScopes`), so `read` until a propose tool exists. The 401 asks for
   * them, the metadata lists them, and authorization offers no more.
   */
  readonly scopes: readonly Scope[];
  readonly lifetimes: McpLifetimes;
}

/** Seconds, except where named. */
export interface McpLifetimes {
  /** A pending authorization request, from Claude's redirect to the user's decision. */
  readonly requestSeconds: number;
  /** An authorization code, from the redirect to the token request. */
  readonly codeSeconds: number;
  readonly accessTokenSeconds: number;
  /** A refresh token; each rotation issues a new one with a fresh lifetime. */
  readonly refreshTokenSeconds: number;
  /** A grant, from consent, however often it is refreshed: then the user consents again. */
  readonly grantSeconds: number;
}

/**
 * Ten minutes to decide (the MCP security guide's figure for state), one
 * minute to redeem a code (RFC 6749 section 4.1.2 says at most ten), access
 * tokens for ten minutes, refresh tokens for thirty days, and a grant for
 * ninety days in all. Revocation does not wait for any of these: every token
 * is looked up on every use.
 */
export const DEFAULT_LIFETIMES: McpLifetimes = Object.freeze({
  requestSeconds: 600,
  codeSeconds: 60,
  accessTokenSeconds: 600,
  refreshTokenSeconds: 30 * 24 * 3600,
  grantSeconds: 90 * 24 * 3600,
});

/** The MCP endpoint's path on the site. */
export const MCP_PATH = '/mcp';

/** An https origin, or http on a loopback host for local work; null for anything else. */
function issuerOf(origin: string): string | null {
  if (!URL.canParse(origin)) return null;
  const url = new URL(origin);
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  return secure && url.origin === origin ? origin : null;
}

/** The configuration for one site origin, or null when it is not exactly an origin. */
export function mcpConfig(
  origin: string,
  scopes: readonly Scope[],
  lifetimes = DEFAULT_LIFETIMES,
): McpConfig | null {
  const issuer = issuerOf(origin);
  if (issuer === null) return null;
  return {
    scopes,
    issuer,
    resource: `${issuer}${MCP_PATH}`,
    endpoints: {
      authorize: `${issuer}/oauth/authorize`,
      token: `${issuer}/oauth/token`,
      revoke: `${issuer}/oauth/revoke`,
      consent: `${issuer}/connect`,
      resourceMetadata: `${issuer}/.well-known/oauth-protected-resource${MCP_PATH}`,
    },
    lifetimes,
  };
}
