import 'server-only';
import { DbError } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { logServerError } from '@/observability/server-log';
import { dbErrorLogFields } from '@/server/db-response';
import { methodNotAllowed, rateLimitedResponse } from '@/server/route-answers';
import { INSTANCE_BUDGETS } from '@/server/route-budget';
import { authorize } from './authorize';
import { oauthClientBudget } from './client-budget';
import type { McpConfig } from './config';
import {
  authorizationServerMetadataResponse,
  protectedResourceMetadataResponse,
} from './discovery';
import { liveStore } from './live-store';
import { mcpEndpoint } from './mcp-endpoint';
import { revocationEndpoint } from './revocation';
import type { OAuthStore } from './store';
import { mcpSite, notFound } from './switch';
import { tokenEndpoint } from './token-endpoint';
import { liveToolDeps } from './tools/live-deps';
import type { ToolDeps } from './tools/tool-kit';

/**
 * The Claude connection's routes as the app/ files call them, each with
 * `process.env`: the switch and the single origin first (404 otherwise,
 * exactly like an unknown path), then, on /oauth/*, the sender's budget
 * (429), then the framework-free handler with the live store. A database
 * failure is a 503 with a fixed code, logged by its code and SQLSTATE.
 */
type Live = (request: Request, env: EnvSource) => Promise<Response>;

function unavailable(): Response {
  return Response.json(
    { error: 'temporarily_unavailable' },
    { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' } },
  );
}

async function served(
  request: Request,
  env: EnvSource,
  work: (config: McpConfig) => Promise<Response>,
): Promise<Response> {
  const site = mcpSite(env, request.url);
  if (!site.on) return notFound();
  try {
    return await work(site.config);
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    logServerError('mcp.db_failed', dbErrorLogFields(error));
    return unavailable();
  }
}

/** The same, after charging the sender's network, with the store: every /oauth/* route. */
function oauth(
  work: (request: Request, config: McpConfig, store: OAuthStore) => Promise<Response>,
): Live {
  return (request, env) =>
    served(request, env, async (config) => {
      const decision = await oauthClientBudget()(request);
      if (!decision.ok) return rateLimitedResponse(decision.retryAfterSeconds);
      return work(request, config, liveStore(env).store);
    });
}

export const protectedResourceRoute: Live = (request, env) =>
  served(request, env, (config) => Promise.resolve(protectedResourceMetadataResponse(config)));

export const authorizationServerRoute: Live = (request, env) =>
  served(request, env, (config) => Promise.resolve(authorizationServerMetadataResponse(config)));

export const authorizeRoute: Live = oauth((request, config) => authorize(request, { config }));

export const tokenRoute: Live = oauth((request, config, store) =>
  tokenEndpoint(request, { config, store }),
);

export const revokeRoute: Live = oauth((request, _config, store) =>
  revocationEndpoint(request, { store }),
);

/** Tools without a database: never reached, since no token can be checked without one. */
function noDatabaseTools(): ToolDeps {
  const fail = () => Promise.reject(new DbError('unavailable'));
  return {
    account: fail,
    contacts: fail,
    holdings: fail,
    log: logServerError,
    agent: {
      appPaused: () => false,
      createSwap: fail,
      createSend: fail,
      cancel: fail,
      pause: fail,
      list: fail,
      activity: fail,
    },
  };
}

let instanceEndpoint: { readonly issuer: string; readonly serve: Live } | null = null;

/**
 * This instance's /mcp handler, made once: the site's origin and its
 * database pool don't change while an instance runs, and the SDK's handler
 * is meant to be long-lived (it also warns once, on creation, that JSON
 * answers drop mid-call notifications, which these tools never send).
 */
function endpointFor(config: McpConfig, env: EnvSource): Live {
  if (instanceEndpoint?.issuer === config.issuer) return instanceEndpoint.serve;
  const { store, db } = liveStore(env);
  const endpoint = mcpEndpoint({
    config,
    store,
    budget: INSTANCE_BUDGETS.read,
    log: logServerError,
    toolDeps: db === null ? noDatabaseTools() : liveToolDeps(db, env),
  });
  instanceEndpoint = { issuer: config.issuer, serve: (request) => endpoint(request) };
  return instanceEndpoint.serve;
}

/**
 * POST /mcp. A request without a token gets the 401 challenge even with no
 * database; the user's budget is the kit's read budget, by the token's user.
 * That is our own user ID, and their page's requests are counted by Privy's,
 * so an app that asks a lot never uses up what they need to answer it.
 */
export const mcpRoute: Live = (request, env) =>
  served(request, env, (config) => endpointFor(config, env)(request, env));

/** Any other method on one of these paths: 404 while off, like any unknown path; 405 while on. */
export function otherMethod(allow: string): Live {
  return (request, env) => served(request, env, () => Promise.resolve(methodNotAllowed(allow)));
}
