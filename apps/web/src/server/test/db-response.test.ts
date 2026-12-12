import { DB_ERROR_CODES, DbError, type DbErrorCode } from '@voxsol/db';
import { describe, expect, it } from 'vitest';
import {
  dbErrorLogFields,
  dbErrorResponse,
  dbErrorStatus,
  notConfiguredResponse,
} from '../db-response';

async function answer(response: Response): Promise<[number, unknown, string | null]> {
  return [response.status, await response.json(), response.headers.get('cache-control')];
}

describe('notConfiguredResponse', () => {
  it('is a 503 with the usual JSON error body, never cached, and no Retry-After', async () => {
    const response = notConfiguredResponse();
    expect(await answer(response)).toEqual([503, { error: 'not_configured' }, 'no-store']);
    expect(response.headers.get('retry-after')).toBeNull();
  });
});

describe('dbErrorStatus', () => {
  const expected: Record<DbErrorCode, number> = {
    invalid_input: 400,
    config_invalid: 500,
    tls_ca_missing: 500,
    tls_unverified: 500,
    user_not_found: 404,
    wallet_mismatch: 409,
    wallet_taken: 409,
    invite_not_found: 404,
    invite_expired: 409,
    invite_used_up: 409,
    invite_already_redeemed: 409,
    contact_not_found: 404,
    contact_name_taken: 409,
    contact_change_out_of_order: 409,
    contact_change_replayed: 409,
    first_use_replayed: 409,
    idempotency_key_taken: 409,
    proposal_not_found: 404,
    proposal_expired: 409,
    proposal_limit_pending: 429,
    proposal_limit_hourly: 429,
    agent_request_limit_pending: 429,
    agent_request_limit_hourly: 429,
    agent_paused: 409,
    deletion_requested: 409,
    action_in_flight: 409,
    ledger_entry_not_found: 404,
    invalid_transition: 409,
    audit_chain_conflict: 500,
    immutable: 500,
    conflict: 409,
    not_found: 404,
    permission_denied: 500,
    timeout: 503,
    unavailable: 503,
    database_error: 500,
  };

  it('maps every code the package can throw', () => {
    for (const code of DB_ERROR_CODES)
      expect([code, dbErrorStatus(code)]).toEqual([code, expected[code]]);
  });
});

describe('dbErrorResponse', () => {
  it('names a conflict or a limit, so the client knows what to do', async () => {
    expect(await answer(dbErrorResponse(new DbError('contact_change_out_of_order')))).toEqual([
      409,
      { error: 'contact_change_out_of_order' },
      'no-store',
    ]);
    expect(await answer(dbErrorResponse(new DbError('proposal_limit_hourly')))).toEqual([
      429,
      { error: 'proposal_limit_hourly' },
      'no-store',
    ]);
  });

  it('asks the client to wait out an outage', async () => {
    const response = dbErrorResponse(new DbError('timeout', '57014'));
    expect(await answer(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
    expect(response.headers.get('retry-after')).toBe('30');
  });

  it('never shows a client an internal code', async () => {
    const internal: DbErrorCode[] = [
      'permission_denied',
      'tls_unverified',
      'database_error',
      'immutable',
    ];
    for (const code of internal) {
      const [status, body] = await answer(dbErrorResponse(new DbError(code)));
      expect([status, body]).toEqual([500, { error: 'internal_error' }]);
    }
    expect((await answer(dbErrorResponse(new DbError('invalid_input'))))[1]).toEqual({
      error: 'bad_request',
    });
    expect((await answer(dbErrorResponse(new DbError('proposal_not_found'))))[1]).toEqual({
      error: 'not_found',
    });
  });
});

describe('dbErrorLogFields', () => {
  it('logs the fixed code and SQLSTATE only', () => {
    expect(dbErrorLogFields(new DbError('conflict', '23505'))).toEqual({
      dbError: 'conflict',
      sqlState: '23505',
    });
    expect(dbErrorLogFields(new DbError('unavailable'))).toEqual({
      dbError: 'unavailable',
      sqlState: null,
    });
  });
});
