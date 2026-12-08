import { requoteRoute } from '@/features/swap/server/swap-routes';
import { methodNotAllowed } from '@/server/route-answers';

const requote = requoteRoute();

/** A fresh quote for a pending swap. The logic and its tests live in features/swap/server. */
export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return requote(request, { env: process.env }, context);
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
