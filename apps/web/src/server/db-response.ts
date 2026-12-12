import 'server-only';
import type { DbError, DbErrorCode } from '@voxsol/db';
import type { LogValue } from '@/observability/server-log';

/** Every /api answer is JSON and never cached. */
const NO_STORE = { 'Cache-Control': 'no-store' } as const;
/** How long a client should wait before retrying a database outage. */
const RETRY_AFTER_SECONDS = 30;

/**
 * The database isn't set up (db.ts says why, in the logs only): 503 with
 * the app's usual error body. Not an outage, so no Retry-After: retrying
 * won't help until someone sets it up.
 */
export function notConfiguredResponse(): Response {
  return Response.json({ error: 'not_configured' }, { status: 503, headers: NO_STORE });
}

/** The codes a client can act on, each answered as itself: reload, rename, wait. */
const CONFLICTS: ReadonlySet<DbErrorCode> = new Set<DbErrorCode>([
  'contact_name_taken',
  'contact_change_out_of_order',
  'contact_change_replayed',
  'first_use_replayed',
  'idempotency_key_taken',
  'invite_expired',
  'invite_used_up',
  'invite_already_redeemed',
  'invalid_transition',
  'proposal_expired',
  'action_in_flight',
  'conflict',
  'agent_paused',
  'deletion_requested',
  'wallet_mismatch',
  'wallet_taken',
]);

const NOT_FOUND: ReadonlySet<DbErrorCode> = new Set<DbErrorCode>([
  'user_not_found',
  'invite_not_found',
  'contact_not_found',
  'proposal_not_found',
  'ledger_entry_not_found',
  'not_found',
]);

const LIMITS: ReadonlySet<DbErrorCode> = new Set<DbErrorCode>([
  'proposal_limit_pending',
  'proposal_limit_hourly',
  'agent_request_limit_pending',
  'agent_request_limit_hourly',
]);

/**
 * The HTTP status for a DbError code, as packages/db/README.md maps them:
 * invalid_input 400, the not-found codes 404, the conflicts 409 (plus
 * contact_change_replayed, an old signed change sent again), the proposal
 * limits 429, unavailable and timeout 503, and 500 for the rest, which are
 * our own faults (a refused permission, a broken certificate, a bug).
 */
export function dbErrorStatus(code: DbErrorCode): number {
  if (code === 'invalid_input') return 400;
  if (NOT_FOUND.has(code)) return 404;
  if (CONFLICTS.has(code)) return 409;
  if (LIMITS.has(code)) return 429;
  if (code === 'unavailable' || code === 'timeout') return 503;
  return 500;
}

/**
 * A route's answer to a DbError. A conflict or a limit is named, so the
 * client knows what to do; anything else gets the app's generic word, so
 * no internal code (permission_denied, tls_unverified, database_error)
 * reaches a client. An outage asks the client to wait 30 seconds.
 */
export function dbErrorResponse(error: DbError): Response {
  const status = dbErrorStatus(error.code);
  if (status === 409 || status === 429) {
    return Response.json({ error: error.code }, { status, headers: NO_STORE });
  }
  if (status === 503) {
    const headers = { ...NO_STORE, 'Retry-After': String(RETRY_AFTER_SECONDS) };
    return Response.json({ error: 'unavailable' }, { status, headers });
  }
  const word = status === 400 ? 'bad_request' : status === 404 ? 'not_found' : 'internal_error';
  return Response.json({ error: word }, { status, headers: NO_STORE });
}

/** Fields for a log line about a DbError: its fixed code and SQLSTATE, never its message. */
export function dbErrorLogFields(error: DbError): Record<string, LogValue> {
  return { dbError: error.code, sqlState: error.sqlState ?? null };
}
