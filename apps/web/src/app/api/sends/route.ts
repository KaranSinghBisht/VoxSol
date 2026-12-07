import { listRoute, planRoute } from '@/features/send/server/send-routes';
import { methodNotAllowed } from '@/server/route-answers';

const list = listRoute();
const plan = planRoute();

/** The user's open sends. The logic and its tests live in features/send/server. */
export function GET(request: Request): Promise<Response> {
  return list(request, { env: process.env });
}

/** Plans a send to one of the user's saved contacts. */
export function POST(request: Request): Promise<Response> {
  return plan(request, { env: process.env });
}

/** Every other method answers in JSON, like the rest of /api. */
function other(): Response {
  return methodNotAllowed('GET, HEAD, POST');
}

export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
