/**
 * The Claude connection's smoke checks (src/features/mcp), used by smoke.ts.
 *
 * Off (MCP_ENABLED unset, as in production until the owner's test): every
 * one of its paths answers exactly like an unknown /api path, the consent
 * page is the ordinary not-found page, and Connected apps still refuses a
 * request without a token like every user route.
 *
 * On (a second local `next start` with MCP_ENABLED=1): both discovery
 * documents for this one origin asking for `read` only, the 401 challenge
 * on /mcp without a token, Claude's authorization request reaching our
 * consent page with nothing stored (this run has no database), and one
 * from an unknown client that is never redirected to the address it
 * named: only to our own error page. Every request here is read-only or refused, so it is
 * safe against a deployment.
 */

export interface McpOutcome {
  readonly detail: string;
  readonly problems: readonly string[];
}

export interface McpCheck {
  readonly name: string;
  readonly run: (origin: string, reporting: boolean) => Promise<McpOutcome>;
}

/** smoke.ts's HTML page check, passed in so this file never runs smoke.ts's main. */
export type PageCheck = (path: string, status: number, mustContain?: readonly string[]) => McpCheck;

export type McpMode = 'off' | 'on';

const NOT_FOUND = JSON.stringify({ error: 'not_found' });

function statusIs(response: Response, status: number): string[] {
  return response.status === status
    ? []
    : [`status ${String(response.status)}, expected ${String(status)}`];
}

/** A path of the connection with the switch off: the catch-all's exact JSON 404, never cached. */
function absent(method: string, path: string): McpCheck {
  return {
    name: `${method} ${path} (off)`,
    run: async (origin) => {
      const response = await fetch(origin + path, { method, redirect: 'manual' });
      const body = await response.text();
      const problems = [
        ...statusIs(response, 404),
        ...(body === NOT_FOUND ? [] : [`body is ${body.slice(0, 80)}`]),
        ...(response.headers.get('cache-control') === 'no-store' ? [] : ['not no-store']),
      ];
      return { detail: `${String(response.status)}, ${body.slice(0, 40)}`, problems };
    },
  };
}

/** One discovery document for this origin: JSON, cacheable, read only, no registration. */
function discovery(path: string, expect: (origin: string) => Record<string, unknown>): McpCheck {
  return {
    name: `GET ${path} (on)`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const wanted = expect(origin);
      const wrong = Object.entries(wanted).filter(
        ([key, value]) => JSON.stringify(body[key]) !== JSON.stringify(value),
      );
      const problems = [
        ...statusIs(response, 200),
        ...wrong.map(([key]) => `${key} is ${JSON.stringify(body[key])}`),
        ...('registration_endpoint' in body ? ['a registration endpoint is advertised'] : []),
        ...(JSON.stringify(body).includes('offline_access') ? ['offline_access is listed'] : []),
      ];
      return {
        detail: `${String(response.status)}, ${String(Object.keys(body).length)} fields`,
        problems,
      };
    },
  };
}

/** /mcp without a token: the 401 whose challenge starts Claude's sign-in. */
function challenge(): McpCheck {
  return {
    name: 'POST /mcp (no token, on)',
    run: async (origin) => {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        redirect: 'manual',
      });
      await response.arrayBuffer();
      const header = response.headers.get('www-authenticate');
      const wanted = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read propose"`;
      const problems = [
        ...statusIs(response, 401),
        ...(header === wanted ? [] : [`challenge is ${String(header)}`]),
      ];
      return {
        detail: `${String(response.status)}, ${header === wanted ? 'challenge' : 'no challenge'}`,
        problems,
      };
    },
  };
}

/** An unknown client: sent to our own error page only, never to the redirect it named. */
/**
 * Claude's own request: sent to our consent page with the checked request
 * in the fragment only, and nothing stored (this run has no database, so a
 * write would have failed).
 */
function knownClient(): McpCheck {
  return {
    name: 'GET /oauth/authorize (Claude, on)',
    run: async (origin) => {
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        resource: `${origin}/mcp`,
        scope: 'read',
        state: 'smoke',
      });
      const response = await fetch(`${origin}/oauth/authorize?${query.toString()}`, {
        redirect: 'manual',
      });
      await response.arrayBuffer();
      const location = response.headers.get('location') ?? '';
      const [page = '', fragment = ''] = location.split('#');
      const carried = new URLSearchParams(fragment).get('client_id');
      const problems = [
        ...statusIs(response, 303),
        ...(page === `${origin}/connect` ? [] : [`goes to ${page}, expected our consent page`]),
        ...(carried === query.get('client_id') ? [] : ['the fragment does not carry the request']),
      ];
      return { detail: `${String(response.status)} to ${page}#...`, problems };
    },
  };
}

function unknownClient(): McpCheck {
  const elsewhere = 'https://attacker.example/callback';
  return {
    name: 'GET /oauth/authorize (unknown, on)',
    run: async (origin) => {
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: 'https://attacker.example/client',
        redirect_uri: elsewhere,
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        state: 'smoke',
      });
      const response = await fetch(`${origin}/oauth/authorize?${query.toString()}`, {
        redirect: 'manual',
      });
      await response.arrayBuffer();
      const location = response.headers.get('location');
      const wanted = `${origin}/connect?error=unknown_client`;
      const problems = [
        ...(location === wanted ? [] : [`goes to ${String(location)}, expected only our own page`]),
        ...(location?.includes('attacker.example') === true ? ['redirects to the client'] : []),
      ];
      return { detail: `${String(response.status)} to ${String(location)}`, problems };
    },
  };
}

const OFF_PATHS: readonly (readonly [string, string])[] = [
  ['GET', '/.well-known/oauth-protected-resource/mcp'],
  ['GET', '/.well-known/oauth-authorization-server'],
  ['GET', '/oauth/authorize'],
  ['POST', '/oauth/token'],
  ['POST', '/oauth/revoke'],
  ['POST', '/mcp'],
  ['GET', '/mcp'],
  ['POST', '/api/mcp/consent/open'],
  ['POST', '/api/mcp/consent'],
];

/** The checks for a site in `mode`. Paths that never exist (/oauth/x, /mcp/x) answer the same either way. */
export function mcpChecks(mode: McpMode, page: PageCheck): readonly McpCheck[] {
  const always = [absent('GET', '/oauth/missing'), absent('POST', '/mcp/missing')];
  if (mode === 'off') {
    return [
      ...OFF_PATHS.map(([method, path]) => absent(method, path)),
      ...always,
      page('/en/connect', 404),
    ];
  }
  return [
    discovery('/.well-known/oauth-protected-resource/mcp', (origin) => ({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ['read', 'propose'],
    })),
    discovery('/.well-known/oauth-authorization-server', (origin) => ({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['read', 'propose'],
    })),
    challenge(),
    knownClient(),
    unknownClient(),
    ...always,
    page('/en/connect', 200),
    page('/hi/connect', 200),
  ];
}

/** Whether a deployment has the connection on: its metadata answers only then. */
export async function mcpMode(origin: string): Promise<McpMode> {
  const response = await fetch(`${origin}/.well-known/oauth-authorization-server`, {
    redirect: 'manual',
  });
  await response.arrayBuffer();
  return response.status === 200 ? 'on' : 'off';
}
