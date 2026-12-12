import { allowanceClaim } from '@/features/allowance/server/routes';
import { allowanceNotFound, allowanceOpen } from '@/features/allowance/server/hidden';
import { methodNotAllowed } from '@/server/route-answers';

const handler = allowanceClaim();

/** Stores the device-key signature on the ask before the transaction is broadcast. */
export function POST(request: Request): Promise<Response> | Response {
  if (!allowanceOpen()) return allowanceNotFound();
  return handler(request, { env: process.env });
}

function other(): Response {
  if (!allowanceOpen()) return allowanceNotFound();
  return methodNotAllowed('POST');
}

export const GET = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
