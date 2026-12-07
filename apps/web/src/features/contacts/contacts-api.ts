import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import type { ContactSaveProblem } from './add-contact-flow';
import {
  AddContactResponse,
  ContactErrorBody,
  ContactsResponse,
  RemoveContactResponse,
  contactPath,
  type AddContactRequest,
  type ContactError,
  type StoredContact,
} from './contract';

/**
 * A 404 (no route yet: the catch-all's `not_found`) or a 503 (a route
 * without its database) means contacts aren't available yet, and the
 * section says so instead of failing.
 */
function notAvailableYet(status: number): boolean {
  return status === 404 || status === 503;
}

export type ContactsList =
  | { readonly kind: 'list'; readonly contacts: readonly StoredContact[] }
  | { readonly kind: 'not_available' };

/** GET /api/contacts. */
export function listContacts(
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<ContactsList>> {
  return callApi<ContactsList>(
    {
      path: '/api/contacts',
      signal,
      read: (body) => {
        const parsed = ContactsResponse.safeParse(body);
        return parsed.success
          ? ok({ kind: 'list', contacts: parsed.data.contacts })
          : unavailable();
      },
      readError: (status) => (notAvailableYet(status) ? ok({ kind: 'not_available' }) : null),
    },
    deps,
  );
}

/** What each of the contact routes' fixed error codes means when saving. */
export function contactSaveProblemOf(error: ContactError): ContactSaveProblem {
  switch (error) {
    case 'name_taken':
    case 'address_is_wallet':
    case 'limit_reached':
    case 'address_blocked':
    case 'onboarding_required':
      return error;
    case 'stale_signature':
      return 'clock';
    case 'rate_limited':
      return 'slow_down';
    case 'unavailable':
      return 'not_available';
    case 'unauthorized':
      return 'unavailable';
    case 'invalid_request':
    case 'wrong_wallet':
    case 'signature_invalid':
    case 'contact_not_found':
      return 'rejected';
  }
}

export type SaveContactAnswer = 'saved' | ContactSaveProblem;

/** POST /api/contacts. */
export function saveContact(
  request: AddContactRequest,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<SaveContactAnswer>> {
  return callApi<SaveContactAnswer>(
    {
      path: '/api/contacts',
      method: 'POST',
      body: request,
      signal,
      read: (body) => (AddContactResponse.safeParse(body).success ? ok('saved') : unavailable()),
      readError: (status, body) => {
        const parsed = ContactErrorBody.safeParse(body);
        if (parsed.success) return ok(contactSaveProblemOf(parsed.data.error));
        return notAvailableYet(status) ? ok('not_available') : null;
      },
    },
    deps,
  );
}

/** `gone`: the server had no such contact, which is what removing wanted anyway. */
export type RemoveAnswer = 'removed' | 'gone' | 'not_available';

/** DELETE /api/contacts/{id}. */
export function removeContact(
  id: string,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<RemoveAnswer>> {
  return callApi<RemoveAnswer>(
    {
      path: contactPath(id),
      method: 'DELETE',
      signal,
      read: (body) =>
        RemoveContactResponse.safeParse(body).success ? ok('removed') : unavailable(),
      readError: (status, body) => {
        const parsed = ContactErrorBody.safeParse(body);
        if (parsed.success && parsed.data.error === 'contact_not_found') return ok('gone');
        return notAvailableYet(status) ? ok('not_available') : null;
      },
    },
    deps,
  );
}
