import 'server-only';
import { KIT_ERRORS, type KitError } from '@/features/auth/api-errors';
import { NO_STORE, RETRY_AFTER_SECONDS } from '@/features/auth/server/request-auth';

export { KIT_ERRORS, type KitError };

/** A JSON object to answer with. */
export type JsonBody = Readonly<Record<string, unknown>>;

/** What a handler decides: a body to send, or one of its route's fixed error codes. */
export type RouteAnswer<Code extends string> =
  | { readonly ok: true; readonly status: 200 | 201; readonly body: JsonBody }
  | { readonly ok: false; readonly error: Code };

export function answerOk<Code extends string>(
  body: JsonBody,
  status: 200 | 201 = 200,
): RouteAnswer<Code> {
  return { ok: true, status, body };
}

export function refuse<Code extends string>(error: Code): RouteAnswer<Code> {
  return { ok: false, error };
}

/** Any JSON answer, never cached, with extra headers when given. */
export function jsonResponse(
  body: JsonBody,
  status: number,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** Refusals worth retrying soon: an outage, or no current screening list. */
const RETRY_SOON: ReadonlySet<string> = new Set(['unavailable', 'screening_unavailable']);

/** `{ "error": code }` with its status; a refusal worth retrying soon says when. */
export function errorResponse(error: string, status: number): Response {
  const retry: Record<string, string> = RETRY_SOON.has(error)
    ? { 'Retry-After': String(RETRY_AFTER_SECONDS) }
    : {};
  return jsonResponse({ error }, status, retry);
}

/** One of the kit's own refusals. */
export function kitRefusal(error: KitError): Response {
  return errorResponse(error, KIT_ERRORS[error]);
}

/** The user's request budget is spent: 429 with the seconds until a request is free. */
export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return jsonResponse({ error: 'rate_limited' }, 429, {
    'Retry-After': String(retryAfterSeconds),
  });
}

/**
 * A method the route doesn't take, answered in JSON like the rest of /api
 * (Next.js would answer an empty 405). `allow` lists the methods it does take.
 */
export function methodNotAllowed(allow: string): Response {
  return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: allow });
}

/**
 * The browser gave up on the request, so nobody reads this answer. 499 is
 * the usual "client closed request" status, so the logs say what happened.
 */
export function clientGone(): Response {
  return new Response(null, { status: 499, headers: NO_STORE });
}
