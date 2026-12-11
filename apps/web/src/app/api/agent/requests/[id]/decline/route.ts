import { declineRequestRoute } from '@/features/agent-requests/server/routes';
import { methodNotAllowed } from '@/server/route-answers';

const decline = declineRequestRoute();

/** Declines one waiting request. The logic lives in features/agent-requests/server. */
export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return decline(request, { env: process.env }, context);
}

function other(): Response {
  return methodNotAllowed('POST');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
