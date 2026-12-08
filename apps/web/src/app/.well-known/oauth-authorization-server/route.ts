import { authorizationServerRoute, otherMethod } from '@/features/mcp/server/live-routes';

/**
 * RFC 8414 metadata for our own authorization server. 404 unless
 * MCP_ENABLED is 1 (features/mcp/README.md). Read per request.
 */
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return authorizationServerRoute(request, process.env);
}

function other(request: Request): Promise<Response> {
  return otherMethod('GET, HEAD')(request, process.env);
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
