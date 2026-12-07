import 'server-only';
import { getAddressBook, type AddressBook } from '@voxsol/db';
import { answerOk } from '@/server/route-answers';
import { readRoute, type UserRoute } from '@/server/user-route';
import { CONTACT_ERRORS, type BookResponse } from '../contract';

/**
 * The stored book in the contract's words: the live contacts (name and
 * address only), and the latest change with the field names the browser
 * signs (`change`, `bookAfter`) and its time exactly as signed. The wallet
 * isn't sent: the browser verifies the signature against its own.
 */
export function bookResponseOf(book: AddressBook): BookResponse {
  const latest = book.latest;
  return {
    contacts: book.contacts.map(({ name, address }) => ({ name, address })),
    latestChange:
      latest === null
        ? null
        : {
            action: latest.action,
            name: latest.name,
            address: latest.address,
            change: latest.changeNumber,
            bookAfter: latest.bookHash,
            signedAt: latest.signedAt.toISOString(),
            signature: latest.signature,
          },
  };
}

/** GET /api/contacts: the user's book, for the browser to verify (README.md). */
export const bookRoute: UserRoute = readRoute({
  name: 'contacts.book',
  routePath: '/api/contacts/route',
  errors: CONTACT_ERRORS,
  onboarding: 'required',
  handle: async ({ user, db }) => answerOk(bookResponseOf(await getAddressBook(db, user.id))),
});
