import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { createDb, parseDatabaseUrl } from '../src/client.ts';
import { DbError, toDbError } from '../src/errors.ts';
import { address } from './support/fixtures.ts';

const CLASHING = address('clash');

function serverError(fields: Record<string, string>): InstanceType<typeof postgres.PostgresError> {
  return Object.assign(
    new postgres.PostgresError('duplicate key value violates unique constraint'),
    {
      detail: `Key (wallet_address)=(${CLASHING}) already exists.`,
      query: 'update voxsol.users set wallet_address = $1 where id = $2',
      ...fields,
    },
  );
}

describe('toDbError', () => {
  it('keeps the fixed code and SQLSTATE, and nothing Postgres said about the values', () => {
    const error = toDbError(
      serverError({ code: '23505', constraint_name: 'users_wallet_address_key' }),
    );
    expect(error).toBeInstanceOf(DbError);
    expect([error.code, error.sqlState, error.message]).toEqual([
      'wallet_taken',
      '23505',
      'wallet_taken',
    ]);
    const everything = JSON.stringify({
      own: Object.entries(error),
      message: error.message,
      stack: error.stack,
      cause: error.cause,
    });
    expect(everything).not.toContain(CLASHING);
    expect(everything).not.toContain('update voxsol');
    expect(error.cause).toBeUndefined();
  });

  it('maps our trigger codes and the standard classes', () => {
    const cases: [string, string | undefined, string][] = [
      ['VX001', undefined, 'invalid_transition'],
      ['VX002', undefined, 'proposal_limit_pending'],
      ['VX003', undefined, 'proposal_limit_hourly'],
      ['VX004', undefined, 'audit_chain_conflict'],
      ['VX005', undefined, 'immutable'],
      ['VX006', undefined, 'proposal_expired'],
      ['VX007', undefined, 'wallet_mismatch'],
      ['VX008', undefined, 'invalid_input'],
      ['23503', 'contact_changes_signer', 'wallet_mismatch'],
      ['VX009', undefined, 'contact_change_out_of_order'],
      ['VX010', undefined, 'contact_not_found'],
      ['VX011', undefined, 'conflict'],
      ['VX013', undefined, 'agent_request_limit_pending'],
      ['VX014', undefined, 'agent_request_limit_hourly'],
      ['VX015', undefined, 'agent_paused'],
      ['VX016', undefined, 'not_found'],
      ['23505', 'contact_changes_user_id_change_number_key', 'contact_change_out_of_order'],
      ['23505', 'contacts_live_name', 'contact_name_taken'],
      ['23505', 'first_use_statements_signature_key', 'first_use_replayed'],
      ['23503', 'first_use_statements_wallet', 'wallet_mismatch'],
      ['23505', 'idempotency_keys_pkey', 'idempotency_key_taken'],
      ['23503', 'idempotency_keys_user_id_fkey', 'user_not_found'],
      ['23505', 'something_else', 'conflict'],
      ['23503', 'proposals_contact', 'contact_not_found'],
      ['23503', 'unknown_fkey', 'not_found'],
      ['23514', 'proposals_ten_minutes', 'invalid_input'],
      ['22003', undefined, 'invalid_input'],
      ['42501', undefined, 'permission_denied'],
      ['57014', undefined, 'timeout'],
      ['08006', undefined, 'unavailable'],
      ['53300', undefined, 'unavailable'],
      ['XX000', undefined, 'database_error'],
    ];
    for (const [code, constraint, expected] of cases) {
      const fields: Record<string, string> =
        constraint === undefined ? { code } : { code, constraint_name: constraint };
      expect(toDbError(serverError(fields)).code).toBe(expected);
    }
  });

  it('turns driver and network failures into unavailable or timeout, and anything else into database_error', () => {
    const withCode = (code: string) =>
      Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:6543'), { code });
    expect(toDbError(withCode('ECONNREFUSED')).code).toBe('unavailable');
    expect(toDbError(withCode('CONNECT_TIMEOUT')).code).toBe('unavailable');
    expect(toDbError(withCode('QUEUE_TIMEOUT')).code).toBe('timeout');
    expect(toDbError(withCode('SELF_SIGNED_CERT_IN_CHAIN')).code).toBe('tls_unverified');
    expect(toDbError(withCode('ERR_TLS_CERT_ALTNAME_INVALID')).code).toBe('tls_unverified');
    expect(toDbError(withCode('SSL_NOT_SUPPORTED')).code).toBe('tls_unverified');
    expect(toDbError(withCode('lower-case code')).code).toBe('database_error');
    expect(toDbError(new TypeError('x')).code).toBe('database_error');
    expect(toDbError('a string').code).toBe('database_error');
    expect(toDbError(withCode('ECONNREFUSED')).message).toBe('unavailable');
  });
});

describe('the connection string', () => {
  const GOOD =
    'postgresql://voxsol_app.abcdefghijklmnop:s3cret%23pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';

  it('accepts a Supabase pooler URL', () => {
    expect(parseDatabaseUrl(GOOD).port).toBe('6543');
  });

  it('refuses a missing or malformed one without ever repeating it', () => {
    const bad = [
      undefined,
      '',
      'not a url',
      'mysql://user:s3cret@host/db',
      'postgresql://host:5432/postgres',
      'postgresql://user@host:5432/postgres',
      'postgresql://user:s3cret@host:5432/postgres?sslmode=disable',
      'postgresql://user:s3cret@host:5432/postgres?sslrootcert=/tmp/x',
    ];
    for (const value of bad) {
      let thrown: unknown;
      try {
        parseDatabaseUrl(value);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(DbError);
      expect((thrown as DbError).code).toBe('config_invalid');
      expect((thrown as DbError).message).not.toContain('s3cret');
    }
  });

  const CA = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';

  it('refuses to make a pool with no certificate to verify the server against', () => {
    expect(() => createDb(GOOD, { caCertificate: '' })).toThrow(
      expect.objectContaining({ code: 'tls_ca_missing' }),
    );
  });

  it('builds a pool that verifies the server, without connecting', async () => {
    const db = createDb(GOOD, { caCertificate: CA });
    expect(db.options.prepare).toBe(false);
    expect(db.options.max_pipeline).toBe(1);
    expect(db.options.max).toBe(3);
    expect(db.options.ssl).toMatchObject({
      ca: CA,
      rejectUnauthorized: true,
      servername: 'aws-0-ap-south-1.pooler.supabase.com',
    });
    await db.end();
    expect(() => createDb(GOOD, { caCertificate: CA, max: 0 })).toThrow(DbError);
    expect(() => createDb(GOOD, { caCertificate: CA, max: 1.5 })).toThrow(DbError);
  });
});
