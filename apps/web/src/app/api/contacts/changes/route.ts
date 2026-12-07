import { changeRoute } from '@/features/contacts/server/change-handler';
import { methodNotAllowed } from '@/server/route-answers';

const change = changeRoute({});

/** Stores one signed address book change. The logic and its tests live in features/contacts/server. */
export function POST(request: Request): Promise<Response> {
  return change(request, { env: process.env });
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
