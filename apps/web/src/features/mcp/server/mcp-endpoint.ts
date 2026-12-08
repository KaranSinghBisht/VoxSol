import 'server-only';
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import type { RequestBudget } from '@/security/request-budget';
import { rateLimitedResponse } from '@/server/route-answers';
import { authenticateMcp, type BearerDeps } from './bearer';
import type { RegisteredClient } from './clients';
import { registerTools, TOOLS } from './tools/registry';
import type { ToolDefinition, ToolDeps } from './tools/tool-kit';

export interface McpEndpointDeps extends BearerDeps {
  /** Per user, after the token: the route kit's read budget. */
  readonly budget: RequestBudget;
  /** Faults inside the SDK, logged by class name only. */
  readonly log: ServerLog;
  /** What the read tools read for the token's user. */
  readonly toolDeps: ToolDeps;
  /** Every tool there is; tools/registry.ts TOOLS unless a test says otherwise. */
  readonly tools?: readonly ToolDefinition[];
  /** The registered clients and their ceilings; BETA_CLIENTS unless a test says otherwise. */
  readonly clients?: readonly RegisteredClient[];
}

/**
 * Browsers never call /mcp: Claude's servers and Claude Code do, without
 * an Origin header. The transport spec requires refusing a present Origin
 * that is not valid (DNS rebinding); a bearer token is never sent by a
 * browser on its own, so this only narrows who can try. Claude's own web
 * origins are allowed in case its servers send one, which no page says.
 */
const ALLOWED_ORIGINS: ReadonlySet<string> = new Set(['https://claude.ai', 'https://claude.com']);

/** Most JSON-RPC requests here are under 1 KiB; the SDK would read 4 MiB. */
const MAX_MCP_BODY_BYTES = 64 * 1024;

function forbiddenOrigin(): Response {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32600, message: 'Forbidden origin' } },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * One server per request, built for the token that came with it: its
 * user's data only, and its client's tools only (tools/registry.ts). A
 * request without a verified token never reaches here.
 */
function serverFor(authInfo: AuthInfo | undefined, deps: McpEndpointDeps): McpServer {
  const server = new McpServer({ name: 'voxsol', version: '0.2.0' });
  const userId = authInfo?.extra?.userId;
  if (authInfo === undefined || typeof userId !== 'string') return server;
  registerTools(
    server,
    { scopes: authInfo.scopes, clientId: authInfo.clientId },
    { userId, deps: deps.toolDeps },
    deps.tools ?? TOOLS,
    deps.clients,
  );
  return server;
}

/**
 * POST /mcp, framework free. In order: Origin (403), the bearer token (401
 * with the challenge, before anything else is read), the user's budget
 * (429), then the official SDK's handler, which serves MCP 2026-07-28 and,
 * statelessly, 2025-era clients (hosted Claude implements the 2025
 * authorization specs; Claude Code speaks 2026-07-28), and answers a tool
 * the token lacks the scope for with 403 insufficient_scope. Answers are
 * single JSON bodies, never streams, so a function never holds a
 * connection open.
 */
export function mcpEndpoint(deps: McpEndpointDeps): (request: Request) => Promise<Response> {
  const handler = createMcpHandler(({ authInfo }) => serverFor(authInfo, deps), {
    legacy: 'stateless',
    responseMode: 'json',
    // subscriptions/listen would hold an SSE stream open; nothing here notifies, so none is served.
    maxSubscriptions: 0,
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
    onerror: (error) => {
      deps.log('mcp.sdk_error', { detail: describeError(error) });
    },
  });
  return async (request) => {
    const origin = request.headers.get('origin');
    if (origin !== null && !ALLOWED_ORIGINS.has(origin)) return forbiddenOrigin();
    const auth = await authenticateMcp(request, deps);
    if (!auth.ok) return auth.response;
    const decision = await deps.budget(auth.userId);
    if (!decision.ok) return rateLimitedResponse(decision.retryAfterSeconds);
    return handler.fetch(request, { authInfo: auth.authInfo });
  };
}
