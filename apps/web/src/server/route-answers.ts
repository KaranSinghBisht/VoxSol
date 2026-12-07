import 'server-only';
import { NO_STORE, RETRY_AFTER_SECONDS } from '@/features/auth/server/request-auth';

/**
 * The refusals the route kit answers itself, before or around a handler,
 * and their statuses. A route adds its contract's own codes (its `errors`
 * table). `invalid_request`, `rate_limited`, `onboarding_required` and
 * `unavailable` are the contracts' own words; the other two never reach the
 * app's own pages: `forbidden_origin` only answers a request from another
 * site, and `internal_error` is our bug.
 */
export const KIT_ERRORS = {
  invalid_request: 400,
  forbidden_origin: 403,
  onboarding_required: 403,
  rate_limited: 429,
  internal_error: 500,
  unavailable: 503,
} as const;
export type KitError = keyof typeof KIT_ERRORS;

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

/** `{ "error": code }` with its status; an outage also says when to come back. */
export function errorResponse(error: string, status: number): Response {
  const retry: Record<string, string> =
    status === 503 ? { 'Retry-After': String(RETRY_AFTER_SECONDS) } : {};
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
