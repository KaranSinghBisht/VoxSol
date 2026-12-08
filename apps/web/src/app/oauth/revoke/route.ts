import { otherMethod, revokeRoute } from '@/features/mcp/server/live-routes';

/** RFC 7009 revocation (features/mcp/server/revocation.ts). 404 unless MCP_ENABLED is 1. */
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return revokeRoute(request, process.env);
}

function other(request: Request): Promise<Response> {
  return otherMethod('POST')(request, process.env);
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
