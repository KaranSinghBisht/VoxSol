import { ok, SIGNED_OUT, unavailable, type ApiOutcome } from './api-outcome';

/**
 * Reads a GET /api/me body for the user this page thinks is signed in. The
 * server naming someone else means the token belongs to another session
 * (such as a sign-in from another tab), so this page's session is over:
 * signed out. A body /api/me never sends is unavailable.
 */
export function readMeResponse(body: unknown, userId: string): ApiOutcome<string> {
  if (typeof body !== 'object' || body === null || !('userId' in body)) return unavailable();
  const named = body.userId;
  if (typeof named !== 'string') return unavailable();
  return named === userId ? ok(named) : SIGNED_OUT;
}
