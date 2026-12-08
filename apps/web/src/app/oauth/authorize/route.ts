import { authorizeRoute, otherMethod } from '@/features/mcp/server/live-routes';

/** The OAuth authorization endpoint (features/mcp/server/authorize.ts). 404 unless MCP_ENABLED is 1. */
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return authorizeRoute(request, process.env);
}

function other(request: Request): Promise<Response> {
  return otherMethod('GET, HEAD')(request, process.env);
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
