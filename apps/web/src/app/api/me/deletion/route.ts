import {
  keepAccountRoute,
  requestDeletionRoute,
} from '@/features/account-deletion/server/deletion-route';
import { methodNotAllowed } from '@/server/route-answers';

const requestDeletion = requestDeletionRoute();
const keep = keepAccountRoute();

/** Asks to delete the signed-in account. The database stamps the time. */
export function POST(request: Request): Promise<Response> {
  return requestDeletion(request, { env: process.env });
}

/** Keeps the account. One tap undoes the ask. */
export function DELETE(request: Request): Promise<Response> {
  return keep(request, { env: process.env });
}

function other(): Response {
  return methodNotAllowed('POST, DELETE');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const OPTIONS = other;
