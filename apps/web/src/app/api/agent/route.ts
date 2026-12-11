import { agentInboxLive } from '@/features/agent-requests/server/live';
import { methodNotAllowed } from '@/server/route-answers';

/** Pending asks for the signed-in user. Works with the Claude switch off. */
export function GET(request: Request): Promise<Response> {
  return agentInboxLive(request, process.env);
}

function other(): Response {
  return methodNotAllowed('GET, HEAD');
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
