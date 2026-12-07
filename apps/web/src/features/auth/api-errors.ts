/**
 * The fixed error codes the route kit (src/server/user-route.ts) answers
 * with itself, and their statuses. Every route contract spreads this table
 * into its own, so a contract can never miss a code the kit sends. Shared
 * by the browser and the server: no server-only import here.
 */
export const KIT_ERRORS = {
  /** The body, query or path isn't what the route takes; or no Idempotency-Key where one is needed. */
  invalid_request: 400,
  /** No valid access token. */
  unauthorized: 401,
  /** A state-changing request from another site, or with no Origin. Our own pages never see it. */
  forbidden_origin: 403,
  /** The user hasn't confirmed first use (POST /api/onboarding) yet. */
  onboarding_required: 403,
  /** A method the route doesn't take. */
  method_not_allowed: 405,
  /** The same Idempotency-Key with another request. */
  idempotency_key_reused: 422,
  /** Too many requests; Retry-After says when to come back. */
  rate_limited: 429,
  /** Our bug. Nothing about it is sent. */
  internal_error: 500,
  /** An outage or a timeout on our side; Retry-After says when to come back. */
  unavailable: 503,
  /** No database is set up yet. Retrying won't help until one is. */
  not_configured: 503,
} as const;
export type KitError = keyof typeof KIT_ERRORS;

/**
 * What a route that screens addresses may answer, by the rule it declares:
 * `address_blocked` for an address the sanctions list names, and
 * `screening_unavailable` (only under the strict rule money routes use)
 * when there is no current list to say.
 */
export const SCREENING_ERRORS = {
  address_blocked: 422,
  screening_unavailable: 503,
} as const;
export type ScreeningError = keyof typeof SCREENING_ERRORS;
