/**
 * What a call to one of VoxSol's API routes came to:
 * - ok: a 2xx answer, read into its value;
 * - signed-out: the server refused the session (401), or the session
 *   belongs to someone else, so the user has to sign in again;
 * - unavailable: nothing usable came back, from a fault on our side or
 *   upstream, the network, no answer within the deadline, or too many
 *   requests (a 429, marked `rateLimited`). `retryAfterSeconds` is the
 *   server's Retry-After, when it sent one.
 */
export type ApiOutcome<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'signed-out' }
  | {
      readonly kind: 'unavailable';
      readonly retryAfterSeconds: number | null;
      /** True for a 429: nothing is broken, the user asked too often and only has to wait. */
      readonly rateLimited: boolean;
    };

export const SIGNED_OUT: ApiOutcome<never> = { kind: 'signed-out' };

export function ok<T>(value: T): ApiOutcome<T> {
  return { kind: 'ok', value };
}

export function unavailable(retryAfterSeconds: number | null = null): ApiOutcome<never> {
  return { kind: 'unavailable', retryAfterSeconds, rateLimited: false };
}

/** A 429: the user's request budget is spent for the moment. */
export function tooManyRequests(retryAfterSeconds: number | null): ApiOutcome<never> {
  return { kind: 'unavailable', retryAfterSeconds, rateLimited: true };
}

/**
 * The outcome of an answer outside 200 to 299. Only a 401 means the
 * session was refused (our routes send it with WWW-Authenticate). A 429
 * means too many requests, which a short wait cures. The rest are
 * unavailable: a 5xx can pass, and a user can do nothing about any other
 * 4xx except try again.
 */
export function outcomeOfStatus(
  status: number,
  retryAfter: string | null,
  now: number,
): ApiOutcome<never> {
  if (status === 401) return SIGNED_OUT;
  const seconds = parseRetryAfter(retryAfter, now);
  return status === 429 ? tooManyRequests(seconds) : unavailable(seconds);
}

const DELAY_SECONDS = /^\d+$/;
/**
 * An HTTP date in the form senders must use, "Thu, 03 Dec 2026 10:00:45 GMT",
 * or the obsolete "Thursday, 03-Dec-26 10:00:45 GMT". The check comes before
 * Date.parse, which reads almost anything ("1.5" and "-5" become dates long
 * past) and would turn a garbled header into "retry now".
 */
const HTTP_DATE = /^[A-Za-z]{3,9}, [0-9A-Za-z -]+ \d{2}:\d{2}:\d{2} GMT$/;

/**
 * A Retry-After header as whole seconds from `now`: either delay-seconds or
 * an HTTP date (RFC 9110, section 10.2.3). Null when absent or unreadable;
 * a date in the past is 0.
 */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (DELAY_SECONDS.test(trimmed)) return Number(trimmed);
  if (!HTTP_DATE.test(trimmed)) return null;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

/** The longest Retry-After the app waits out by itself. Past it, only the user's "Try again" asks. */
export const MAX_AUTOMATIC_RETRY_SECONDS = 60;

/**
 * How long to wait before asking again without the user, or null for no
 * automatic retry. Only an unavailable answer that said when to come back
 * (Retry-After), and not too far off, gets one: the app never asks sooner
 * than the server said, and never guesses a delay of its own.
 */
export function automaticRetryDelayMs(outcome: ApiOutcome<unknown>): number | null {
  if (outcome.kind !== 'unavailable') return null;
  const seconds = outcome.retryAfterSeconds;
  if (seconds === null || seconds > MAX_AUTOMATIC_RETRY_SECONDS) return null;
  return seconds * 1000;
}
