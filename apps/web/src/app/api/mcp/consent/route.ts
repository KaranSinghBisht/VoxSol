import { consentDecisionLive } from '@/features/mcp/server/live-user-routes';
import { methodNotAllowed } from '@/server/route-answers';

/** The user's decision on a request. 404 unless MCP_ENABLED is 1. */
export function POST(request: Request): Promise<Response> {
  return consentDecisionLive(request, process.env);
}

function other(): Response {
  return methodNotAllowed('POST');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
