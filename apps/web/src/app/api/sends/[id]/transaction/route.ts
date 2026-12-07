import { reissueRoute } from '@/features/send/server/send-routes';
import { methodNotAllowed } from '@/server/route-answers';

const reissue = reissueRoute();

/** A fresh transaction for a pending send. The logic and its tests live in features/send/server. */
export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return reissue(request, { env: process.env }, context);
}

/** Every other method answers in JSON, like the rest of /api. */
function other(): Response {
  return methodNotAllowed('POST');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
