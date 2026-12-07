import { createHash, randomBytes } from 'node:crypto';
import { vi } from 'vitest';
import type { ClientMetadataDeps, MetadataTransport, ResolveHost } from '../client-metadata';
import type { ClientHostPolicy } from '../client-id';
import { mcpConfig, type McpConfig } from '../config';

/** The site as production names it; the consent routes' own requests come from the kit's test origin. */
export const ISSUER = 'https://voxsol.app';
export const CONFIG: McpConfig = mcpConfig(ISSUER) ?? fail();

function fail(): never {
  throw new Error('test configuration');
}

/**
 * Claude's two client documents exactly as claude.ai served them on 7 Dec
 * 2026 (README, "What Claude requires"). The tests never fetch them: the
 * fake internet below serves these bytes.
 */
export const CLAUDE = {
  clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirectUri: 'https://claude.ai/api/mcp/auth_callback',
  document: {
    client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    client_name: 'Claude',
    client_uri: 'https://claude.ai',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    grant_types: [
      'authorization_code',
      'refresh_token',
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
    ],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
} as const;

export const CLAUDE_CODE = {
  clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
  /** Claude Code listens on a port it picks per session; the document lists the URI without one. */
  redirectUri: 'http://localhost:3118/callback',
  document: {
    client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
    client_name: 'Claude Code',
    client_uri: 'https://claude.ai',
    redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
} as const;

/**
 * A public address for claude.ai in the fake internet (inside Anthropic's
 * published range). Nothing connects to it: the documentation blocks of RFC
 * 5737 are refused as special-use, so a test needs a real-looking one.
 */
export const PUBLIC_ADDRESS = '160.79.104.10';

export interface Site {
  readonly addresses: readonly string[];
  /** Each path's answer, made fresh per fetch. */
  readonly paths: Readonly<Record<string, () => Response>>;
}

export function jsonDocument(
  body: unknown,
  init: { readonly status?: number; readonly contentType?: string } = {},
): () => Response {
  return () =>
    new Response(JSON.stringify(body), {
      status: init.status ?? 200,
      headers: { 'content-type': init.contentType ?? 'application/json' },
    });
}

/**
 * The internet as the tests see it: host names, their addresses, and what
 * each path answers. Every fetch is recorded with the address the caller
 * pinned, so a test can check the connection went where the check said.
 */
export function fakeInternet(sites: Readonly<Record<string, Site>>) {
  const fetches: { readonly url: string; readonly address: string }[] = [];
  const resolve = vi.fn<ResolveHost>((hostname) => {
    const site = sites[hostname];
    return site === undefined
      ? Promise.reject(new Error('ENOTFOUND'))
      : Promise.resolve(site.addresses);
  });
  const transport = vi.fn<MetadataTransport>(({ url, address }) => {
    fetches.push({ url: url.href, address });
    const answer = sites[url.hostname]?.paths[url.pathname];
    return answer === undefined
      ? Promise.resolve(new Response('not found', { status: 404 }))
      : Promise.resolve(answer());
  });
  return { resolve, transport, fetches };
}

/** claude.ai serving both of Claude's documents. */
export function claudeInternet(extra: Readonly<Record<string, Site>> = {}) {
  return fakeInternet({
    'claude.ai': {
      addresses: [PUBLIC_ADDRESS],
      paths: {
        '/oauth/mcp-oauth-client-metadata': jsonDocument(CLAUDE.document),
        '/oauth/claude-code-client-metadata': jsonDocument(CLAUDE_CODE.document),
      },
    },
    ...extra,
  });
}

export function metadataDeps(
  internet: ReturnType<typeof fakeInternet>,
  policy: ClientHostPolicy = new Set(['claude.ai']),
  deadline?: () => AbortSignal,
): ClientMetadataDeps {
  return {
    resolve: internet.resolve,
    transport: internet.transport,
    policy,
    ...(deadline === undefined ? {} : { deadline }),
  };
}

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
