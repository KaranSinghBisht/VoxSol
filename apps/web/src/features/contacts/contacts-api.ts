import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import {
  BookChangeResponse,
  BookResponse,
  ContactErrorBody,
  type BookChangeRequest,
  type ContactError,
} from './contract';

/** Why the server didn't store a change, as the screen explains it. */
export const CHANGE_PROBLEMS = [
  'name_taken',
  'address_is_wallet',
  'limit_reached',
  'address_blocked',
  'onboarding_required',
  'changed_elsewhere',
  'clock',
  'rejected',
  'slow_down',
  'not_available',
  'unavailable',
] as const;
export type ChangeProblem = (typeof CHANGE_PROBLEMS)[number];

/**
 * A 404 (no route yet: the catch-all's `not_found`) or a 503 (a route
 * without its database) means contacts aren't available yet, and the
 * section says so instead of failing.
 */
function notAvailableYet(status: number): boolean {
  return status === 404 || status === 503;
}

export type BookAnswer =
  { readonly kind: 'book'; readonly book: BookResponse } | { readonly kind: 'not_available' };

/** GET /api/contacts: the contacts and the latest signed change, still to be verified. */
export function fetchBook(signal: AbortSignal, deps: ApiCallDeps): Promise<ApiOutcome<BookAnswer>> {
  return callApi<BookAnswer>(
    {
      path: '/api/contacts',
      signal,
      read: (body) => {
        const parsed = BookResponse.safeParse(body);
        return parsed.success ? ok({ kind: 'book', book: parsed.data }) : unavailable();
      },
      readError: (status) => (notAvailableYet(status) ? ok({ kind: 'not_available' }) : null),
    },
    deps,
  );
}

/** What each of the contact routes' fixed error codes means for a change. */
export function changeProblemOf(error: ContactError): ChangeProblem {
  switch (error) {
    case 'name_taken':
    case 'address_is_wallet':
    case 'limit_reached':
    case 'address_blocked':
    case 'onboarding_required':
      return error;
    case 'change_conflict':
    case 'book_mismatch':
    case 'contact_not_found':
      return 'changed_elsewhere';
    case 'stale_signature':
      return 'clock';
    case 'rate_limited':
      return 'slow_down';
    case 'unavailable':
    case 'not_configured':
      return 'not_available';
    case 'unauthorized':
    case 'internal_error':
      return 'unavailable';
    case 'invalid_request':
    case 'invalid_name':
    case 'wrong_wallet':
    case 'signature_invalid':
    case 'forbidden_origin':
    case 'method_not_allowed':
    case 'idempotency_key_reused':
      return 'rejected';
  }
}

export type ChangeAnswer = 'saved' | ChangeProblem;

/** POST /api/contacts/changes: one signed change. */
export function submitChange(
  request: BookChangeRequest,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<ChangeAnswer>> {
  return callApi<ChangeAnswer>(
    {
      path: '/api/contacts/changes',
      method: 'POST',
      body: request,
      signal,
      read: (body) => (BookChangeResponse.safeParse(body).success ? ok('saved') : unavailable()),
      readError: (status, body) => {
        const parsed = ContactErrorBody.safeParse(body);
        if (parsed.success) return ok(changeProblemOf(parsed.data.error));
        return notAvailableYet(status) ? ok('not_available') : null;
      },
    },
    deps,
  );
}
