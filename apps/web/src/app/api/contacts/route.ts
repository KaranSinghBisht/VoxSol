import { bookRoute } from '@/features/contacts/server/book-handler';
import { methodNotAllowed } from '@/server/route-answers';

/** The user's signed address book. The logic and its tests live in features/contacts/server. */
export function GET(request: Request): Promise<Response> {
  return bookRoute(request, { env: process.env });
}

/** Every other method answers in JSON, like the rest of /api. Changes go to /api/contacts/changes. */
function other(): Response {
  return methodNotAllowed('GET, HEAD');
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
