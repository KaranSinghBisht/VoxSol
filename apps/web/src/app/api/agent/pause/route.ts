import { pauseRequestsRoute } from '@/features/agent-requests/server/routes';
import { methodNotAllowed } from '@/server/route-answers';

const pause = pauseRequestsRoute();

/** Pauses AI requests for the signed-in user. Only the app can lift this. */
export function POST(request: Request): Promise<Response> {
  return pause(request, { env: process.env });
}

function other(): Response {
  return methodNotAllowed('POST');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
