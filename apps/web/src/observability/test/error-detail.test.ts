import { DbError } from '@voxsol/db';
import { errors } from 'jose';
import { describe, expect, it } from 'vitest';
import { describeError, errorName } from '../error-detail';

/** Text a server could send back, which must never reach a log. */
const RESPONSE_TEXT = '<html>upstream said: user@example.com Bearer eyJsecret</html>';

describe('errorName', () => {
  it('gives a class name, or "Error" for anything that is not an identifier', () => {
    expect(errorName(new RangeError('x'))).toBe('RangeError');
    expect(errorName(Object.assign(new Error('x'), { name: 'a name: with text' }))).toBe('Error');
  });
});

describe('describeError', () => {
  it("adds the cause's system error code", () => {
    const error = new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    expect(describeError(error)).toBe('TypeError (ECONNRESET)');
  });

  it("adds jose's own fixed code", () => {
    expect(describeError(new errors.JWKSTimeout())).toBe('JWKSTimeout (ERR_JWKS_TIMEOUT)');
    expect(describeError(new errors.JWKSInvalid())).toBe('JWKSInvalid (ERR_JWKS_INVALID)');
  });

  it("gives the error's code before its cause's when both are set", () => {
    const error = Object.assign(new Error('x', { cause: { code: 'UND_ERR_SOCKET' } }), {
      code: 'ERR_SOMETHING',
    });
    expect(describeError(error)).toBe('Error (ERR_SOMETHING, UND_ERR_SOCKET)');
  });

  it("adds a database error's own code and SQLSTATE, and nothing else of it", () => {
    expect(describeError(new DbError('invalid_input'))).toBe('DbError (invalid_input)');
    expect(describeError(new DbError('permission_denied', '42501'))).toBe(
      'DbError (permission_denied, 42501)',
    );
    const odd = Object.assign(new DbError('database_error'), { sqlState: RESPONSE_TEXT });
    expect(describeError(odd)).toBe('DbError (database_error)');
  });

  it('never includes the message, however much it says', () => {
    const error = new errors.JOSEError(RESPONSE_TEXT, { cause: new SyntaxError(RESPONSE_TEXT) });
    expect(describeError(error)).toBe('JOSEError (ERR_JOSE_GENERIC)');
  });

  it('leaves out a name or code that is not an identifier, and numeric codes', () => {
    const error = Object.assign(new Error('x', { cause: { code: `E ${RESPONSE_TEXT}` } }), {
      name: RESPONSE_TEXT,
      code: 23,
    });
    expect(describeError(error)).toBe('Error');
  });

  it.each([
    ['a string', RESPONSE_TEXT],
    ['an object', { body: RESPONSE_TEXT }],
    ['null', null],
  ])('describes %s thrown as a non-error, without its content', (_label, thrown) => {
    expect(describeError(thrown)).toBe('non-error thrown');
  });
});
