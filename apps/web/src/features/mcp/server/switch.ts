import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { logServerWarning, type ServerLog } from '@/observability/server-log';
import { siteOrigins } from '@/server/route-origin';
import { mcpConfig, type McpConfig } from './config';
import { servedScopes } from './tools/registry';

/**
 * The Claude connection's switch: MCP_ENABLED, server only, exactly `1` to
 * turn it on, unset in production until the owner tests it. Off, every
 * route of it answers like a path that doesn't exist. On, it still serves
 * only where the site has exactly one origin (server/route-origin.ts), so
 * a preview, which has two, never issues a token: the issuer and the
 * audience of every token are that one origin.
 */
export type McpSite =
  | { readonly on: true; readonly config: McpConfig }
  | { readonly on: false; readonly why: 'switched_off' | 'no_single_origin' };

let originProblemLogged = false;

/** Logs once per server instance that the switch is on but no single origin can be named. */
function noteOriginProblem(log: ServerLog, problem: string): void {
  if (originProblemLogged) return;
  originProblemLogged = true;
  log('mcp.origin_unusable', { problem });
}

export function mcpSite(env: EnvSource, requestUrl: string, log = logServerWarning): McpSite {
  if (env.MCP_ENABLED !== '1') return { on: false, why: 'switched_off' };
  const site = siteOrigins(env, requestUrl);
  const [origin] = site.ok ? site.origins : [];
  if (!site.ok || site.origins.length !== 1 || origin === undefined) {
    noteOriginProblem(log, site.ok ? `origins_${String(site.origins.length)}` : site.problem);
    return { on: false, why: 'no_single_origin' };
  }
  const config = mcpConfig(origin, servedScopes());
  if (config === null) {
    noteOriginProblem(log, 'origin_not_issuer');
    return { on: false, why: 'no_single_origin' };
  }
  return { on: true, config };
}

/** Exactly what an unknown path answers (app/api/[[...rest]]): nothing says the route exists. */
export function notFound(): Response {
  return Response.json(
    { error: 'not_found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}
