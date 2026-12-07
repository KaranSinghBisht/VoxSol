import { statusRoute } from '@/features/send/server/send-routes';
import { methodNotAllowed } from '@/server/route-answers';

const status = statusRoute();

/** Where one of the user's sends stands. The logic and its tests live in features/send/server. */
export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return status(request, { env: process.env }, context);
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
