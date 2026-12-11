import { resumeRequestsRoute } from '@/features/agent-requests/server/routes';
import { methodNotAllowed } from '@/server/route-answers';

const resume = resumeRequestsRoute();

/** Lifts the signed-in user's pause. Does not un-cancel requests. */
export function POST(request: Request): Promise<Response> {
  return resume(request, { env: process.env });
}

function other(): Response {
  return methodNotAllowed('POST');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
