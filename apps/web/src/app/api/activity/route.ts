import { activityRoute } from '@/features/activity/server/activity-route';
import { methodNotAllowed } from '@/server/route-answers';

const list = activityRoute();

/** The user's sends, swaps and receives. The logic and its tests live in features/activity/server. */
export function GET(request: Request): Promise<Response> {
  return list(request, { env: process.env });
}

/** Every other method answers in JSON, like the rest of /api. */
function other(): Response {
  return methodNotAllowed('GET, HEAD');
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
