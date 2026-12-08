import { otherMethod, protectedResourceRoute } from '@/features/mcp/server/live-routes';

/**
 * RFC 9728 metadata for /mcp, path-aware, as the 401 names it. 404 unless
 * MCP_ENABLED is 1 (features/mcp/README.md). Read per request, never cached
 * at build: the switch and the site's origin are runtime facts.
 */
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return protectedResourceRoute(request, process.env);
}

function other(request: Request): Promise<Response> {
  return otherMethod('GET, HEAD')(request, process.env);
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
