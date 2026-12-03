import { handleMeRequest } from '@/features/auth/server/me-handler';

/** Who is signed in. The logic and its tests live in features/auth/server/me-handler.ts. */
export function GET(request: Request): Promise<Response> {
  return handleMeRequest(request, { env: process.env });
}
