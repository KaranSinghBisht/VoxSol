import { otherMethod, tokenRoute } from '@/features/mcp/server/live-routes';

/** The OAuth token endpoint (features/mcp/server/token-endpoint.ts). 404 unless MCP_ENABLED is 1. */
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return tokenRoute(request, process.env);
}

function other(request: Request): Promise<Response> {
  return otherMethod('POST')(request, process.env);
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
