import { verifyPrivyIdentityToken } from '@/features/auth/server/identity-token';
import { firstUseRoute } from '@/features/onboarding/server/first-use-handler';
import { methodNotAllowed } from '@/server/route-answers';

const firstUse = firstUseRoute({
  verifyIdentity: (token) => verifyPrivyIdentityToken(token, process.env),
});

/** Stores the signed first-use statement. The logic and its tests live in features/onboarding/server. */
export function POST(request: Request): Promise<Response> {
  return firstUse(request, { env: process.env });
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
