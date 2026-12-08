import { mcpRoute, otherMethod } from '@/features/mcp/server/live-routes';

/**
 * The MCP endpoint (features/mcp/server/mcp-endpoint.ts): POST only, no
 * sessions, no streams. 404 unless MCP_ENABLED is 1.
 */
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return mcpRoute(request, process.env);
}

function other(request: Request): Promise<Response> {
  return otherMethod('POST')(request, process.env);
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
