import postgres from 'postgres';

/** Every reason a call into this package can fail. Callers branch on these, never on text. */
export const DB_ERROR_CODES = [
  'invalid_input',
  'config_invalid',
  'tls_ca_missing',
  'tls_unverified',
  'user_not_found',
  'wallet_mismatch',
  'wallet_taken',
  'invite_not_found',
  'invite_expired',
  'invite_used_up',
  'invite_already_redeemed',
  'contact_not_found',
  'contact_name_taken',
  'contact_change_out_of_order',
  'contact_change_replayed',
  'first_use_replayed',
  'idempotency_key_taken',
  'proposal_not_found',
  'proposal_expired',
  'proposal_limit_pending',
  'proposal_limit_hourly',
  'agent_request_limit_pending',
  'agent_request_limit_hourly',
  'agent_paused',
  'deletion_requested',
  'action_in_flight',
  'ledger_entry_not_found',
  'invalid_transition',
  'audit_chain_conflict',
  'immutable',
  'conflict',
  'not_found',
  'permission_denied',
  'timeout',
  'unavailable',
  'database_error',
] as const;

export type DbErrorCode = (typeof DB_ERROR_CODES)[number];

/**
 * The only error this package throws. Its message is its code, and it keeps
 * nothing from the driver: no SQL text, no parameters, no `detail` (which
 * Postgres fills with the values that clashed). `sqlState` is the
 * five-character code Postgres reported, when there was one, for logs.
 */
export class DbError extends Error {
  override readonly name = 'DbError';
  readonly code: DbErrorCode;
  readonly sqlState: string | undefined;

  constructor(code: DbErrorCode, sqlState?: string) {
    super(code);
    this.code = code;
    this.sqlState = sqlState;
  }
}

/** Codes our own triggers raise (see migrations/). */
const OWN_STATES: Readonly<Record<string, DbErrorCode>> = {
  VX001: 'invalid_transition',
  VX002: 'proposal_limit_pending',
  VX003: 'proposal_limit_hourly',
  VX004: 'audit_chain_conflict',
  VX005: 'immutable',
  VX006: 'proposal_expired',
  VX007: 'wallet_mismatch',
  VX008: 'invalid_input',
  VX009: 'contact_change_out_of_order',
  VX010: 'contact_not_found',
  // The 20-per-proposal limit on issued transactions (0011). A conflict, like
  // the same message issued twice: apps/web maps every code to a status, and
  // the send route answers both by refusing another fresh transaction.
  VX011: 'conflict',
  // The user already has 5 authorization requests waiting (0013). A
  // conflict, like VX011; the OAuth store reads the SQLSTATE and answers
  // `too_many` instead of throwing.
  VX012: 'conflict',
  // A fourth unlinked pending agent request, an eleventh in an hour, a
  // request while the user is paused (0016), and a grant that is not a live
  // propose connection of this user.
  VX013: 'agent_request_limit_pending',
  VX014: 'agent_request_limit_hourly',
  VX015: 'agent_paused',
  VX016: 'not_found',
};

/** Unique and foreign-key constraints whose name says what went wrong. */
const CONSTRAINTS: Readonly<Record<string, DbErrorCode>> = {
  users_wallet_address_key: 'wallet_taken',
  invite_redemptions_user_id_key: 'invite_already_redeemed',
  invite_redemptions_pkey: 'invite_already_redeemed',
  contacts_live_name: 'contact_name_taken',
  contact_changes_signer: 'wallet_mismatch',
  contact_changes_user_id_change_number_key: 'contact_change_out_of_order',
  contact_changes_signature_key: 'contact_change_replayed',
  first_use_statements_signature_key: 'first_use_replayed',
  first_use_statements_wallet: 'wallet_mismatch',
  idempotency_keys_pkey: 'idempotency_key_taken',
  idempotency_keys_user_id_fkey: 'user_not_found',
  proposals_contact: 'contact_not_found',
  issued_transactions_proposal: 'proposal_not_found',
  swap_searches_proposal: 'proposal_not_found',
  ledger_entries_proposal: 'proposal_not_found',
  audit_log_proposal: 'proposal_not_found',
  invite_redemptions_user_id_fkey: 'user_not_found',
  contacts_user_id_fkey: 'user_not_found',
  proposals_user_id_fkey: 'user_not_found',
  ledger_entries_user_id_fkey: 'user_not_found',
  audit_log_user_id_fkey: 'user_not_found',
  oauth_requests_user_id_fkey: 'user_not_found',
  oauth_grants_user_id_fkey: 'user_not_found',
  spend_daily_user_id_fkey: 'user_not_found',
  spend_calls_user_id_fkey: 'user_not_found',
};

/** Errors postgres.js raises itself, before or instead of a server answer. */
const CLIENT_CODES: Readonly<Record<string, DbErrorCode>> = {
  CONNECT_TIMEOUT: 'unavailable',
  CONNECTION_CLOSED: 'unavailable',
  CONNECTION_ENDED: 'unavailable',
  CONNECTION_DESTROYED: 'unavailable',
  ECONNREFUSED: 'unavailable',
  ECONNRESET: 'unavailable',
  ENOTFOUND: 'unavailable',
  ETIMEDOUT: 'unavailable',
  EAI_AGAIN: 'unavailable',
  QUEUE_TIMEOUT: 'timeout',
  QUERY_TIMEOUT: 'timeout',
  // The server's certificate didn't check out, or it offered no TLS at all.
  SSL_NOT_SUPPORTED: 'tls_unverified',
  ERR_TLS_CERT_ALTNAME_INVALID: 'tls_unverified',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls_unverified',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'tls_unverified',
  UNABLE_TO_GET_ISSUER_CERT: 'tls_unverified',
  SELF_SIGNED_CERT_IN_CHAIN: 'tls_unverified',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'tls_unverified',
  CERT_HAS_EXPIRED: 'tls_unverified',
  CERT_NOT_YET_VALID: 'tls_unverified',
  CERT_SIGNATURE_FAILURE: 'tls_unverified',
};

function fromSqlState(state: string, constraint: string | undefined): DbErrorCode {
  const own = OWN_STATES[state];
  if (own !== undefined) return own;
  const named = constraint === undefined ? undefined : CONSTRAINTS[constraint];
  if ((state === '23505' || state === '23503') && named !== undefined) return named;
  if (state === '23505') return 'conflict';
  if (state === '23503') return 'not_found';
  // 428C9: a value for a column the database generates itself.
  if (state.startsWith('22') || ['23502', '23514', '428C9'].includes(state)) return 'invalid_input';
  if (state === '42501') return 'permission_denied';
  if (state === '57014' || state === '55P03') return 'timeout';
  if (state.startsWith('08') || state.startsWith('53') || state.startsWith('57P')) {
    return 'unavailable';
  }
  return 'database_error';
}

/** The `code` of a non-Postgres error, when it is a fixed identifier. */
function clientCode(error: Error): string | undefined {
  const code: unknown = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : undefined;
}

/** Any thrown value as a DbError, keeping only fixed codes. */
export function toDbError(error: unknown): DbError {
  if (error instanceof DbError) return error;
  if (error instanceof postgres.PostgresError) {
    const state = /^[0-9A-Z]{5}$/.test(error.code) ? error.code : undefined;
    if (state === undefined) return new DbError('database_error');
    return new DbError(fromSqlState(state, error.constraint_name), state);
  }
  if (error instanceof Error) {
    const code = clientCode(error);
    return new DbError((code === undefined ? undefined : CLIENT_CODES[code]) ?? 'database_error');
  }
  return new DbError('database_error');
}

/** Runs one call into the database, turning whatever it throws into a DbError. */
export async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toDbError(error);
  }
}
