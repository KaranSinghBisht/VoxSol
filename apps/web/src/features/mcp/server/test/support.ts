import { createHash, randomBytes } from 'node:crypto';
import { mcpConfig, type McpConfig } from '../config';
import { SCOPES } from '../scopes';

/** The site as production names it; the consent routes' own requests come from the kit's test origin. */
export const ISSUER = 'https://voxsol.app';
/**
 * Served with both scopes, as it will be once a propose tool exists, so
 * these tests keep proving the propose path (the ceilings, Claude Code's
 * cut, unticking). LIVE_CONFIG is what the site serves today: `read` only.
 */
export const CONFIG: McpConfig = mcpConfig(ISSUER, SCOPES) ?? fail();
export const LIVE_CONFIG: McpConfig = mcpConfig(ISSUER, ['read']) ?? fail();

function fail(): never {
  throw new Error('test configuration');
}

/**
 * Claude's two registered clients, as clients.ts has them, and the
 * redirect each uses: Claude Code picks its loopback port per session.
 */
export const CLAUDE = {
  clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirectUri: 'https://claude.ai/api/mcp/auth_callback',
} as const;

export const CLAUDE_CODE = {
  clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
  redirectUri: 'http://localhost:3118/callback',
} as const;

/** A PKCE pair, as Claude makes one: a random verifier and its S256 challenge. */
export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** A clock the test moves by hand. */
export function testClock(start = Date.parse('2026-12-07T12:00:00Z')) {
  let now = start;
  return {
    now: () => now,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
  };
}

/** A POST with a form body, as Claude's servers send the token and revocation requests. */
export function formPost(url: string, fields: Readonly<Record<string, string>>): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
}

/** The Location of a redirect, parsed. */
export function locationOf(response: Response): URL {
  const location = response.headers.get('location');
  if (location === null) throw new Error(`no redirect (status ${String(response.status)})`);
  return new URL(location);
}

/** The checked parameters /oauth/authorize put in the consent page's fragment. */
export function fragmentOf(response: Response): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(locationOf(response).hash.slice(1)));
}
