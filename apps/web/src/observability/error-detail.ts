import 'server-only';

/** An error class name, such as TypeError: letters and digits only. */
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
/** A fixed error code, such as ECONNRESET, UND_ERR_SOCKET or ERR_JWKS_TIMEOUT. */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** @voxsol/db's own fixed codes, such as invalid_input or permission_denied. */
const DATABASE_CODE = /^[a-z][a-z0-9_]{0,63}$/;
/** A Postgres SQLSTATE, such as 23505 or 42501. */
const SQL_STATE = /^[0-9A-Z]{5}$/;

/**
 * An error's class name, for a log line. Classes set their own names, but
 * anything that isn't a plain identifier is logged as "Error" instead.
 */
export function errorName(error: Error): string {
  return ERROR_NAME.test(error.name) ? error.name : 'Error';
}

/**
 * A thrown value, described for a log line without its message:
 * "TypeError (ECONNRESET)", "JWKSTimeout (ERR_JWKS_TIMEOUT)". That is the
 * error's class name, then its own `code` (a fixed word some libraries set,
 * such as jose's) and its cause's (a system error code, such as Node's), each
 * only when it has the shape of an identifier. So the result is at most about
 * 200 characters of fixed words.
 *
 * The message is always left out: fetch's own is only "fetch failed", and
 * anything else that throws could quote a URL, a header, a token or text a
 * server sent back.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'non-error thrown';
  const codes = [codeOf(error), codeOf(error.cause), ...databaseCodes(error)].filter(
    (code) => code !== undefined,
  );
  const suffix = codes.length === 0 ? '' : ` (${codes.join(', ')})`;
  return `${errorName(error)}${suffix}`;
}

/** The value's `code`, when it is a string with the shape of an identifier. */
function codeOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('code' in value)) return undefined;
  const code: unknown = value.code;
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : undefined;
}

/**
 * A DbError's code and SQLSTATE (@voxsol/db keeps both, and never the
 * driver's message): "DbError (invalid_input)", "DbError (permission_denied,
 * 42501)". Without them a database failure reads as just "DbError".
 */
function databaseCodes(error: Error): (string | undefined)[] {
  if (errorName(error) !== 'DbError') return [];
  const { code, sqlState } = error as { code?: unknown; sqlState?: unknown };
  return [
    typeof code === 'string' && DATABASE_CODE.test(code) ? code : undefined,
    typeof sqlState === 'string' && SQL_STATE.test(sqlState) ? sqlState : undefined,
  ];
}
