import type { Address } from '@solana/kit';
import type { Db } from '@voxsol/db';
import { addressBookHash, bookAfterChange, type BookContact } from '@voxsol/solana/message';
import {
  newPrivyUserId,
  post,
  routeDeps,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { NOW, screeningListing, signedAt } from '@/server/test/support/screening';
import {
  onboardedUser,
  signedBy,
  throwawayWallet,
  type TestWallet,
} from '@/server/test/support/test-wallet';
import type { ScreenAddresses } from '@/server/route-screening';
import type { RouteDeps } from '@/server/user-route';
import type { BookChangeRequest } from '../../contract';
import { changeRoute, type ChangeDeps } from '../change-handler';

type Fields = Omit<BookChangeRequest, 'signature'>;

export interface Edit {
  readonly action: 'add' | 'remove';
  readonly name: string;
  readonly address: Address;
}

/**
 * One change to `before`, signed by `signer` as the browser signs it: the
 * hash of the book after it (or of `overrides.bookAfter`), now. `signAs`
 * signs instead, to forge.
 */
export async function signedChange(
  signer: TestWallet,
  before: readonly BookContact[],
  edit: Edit,
  change: number,
  overrides: Partial<Fields> = {},
  signAs: TestWallet = signer,
): Promise<BookChangeRequest> {
  const after = bookAfterChange(before, edit);
  const hash = after === null ? null : await addressBookHash(after);
  const fields: Fields = {
    ...edit,
    change,
    bookAfter: hash ?? '0'.repeat(64),
    wallet: signer.address,
    signedAt: signedAt(),
    ...overrides,
  };
  return {
    ...fields,
    signature: await signedBy(signAs, { kind: 'address_book_change', ...fields }),
  };
}

/** An onboarded user with a throwaway wallet, a token, and the change route's deps. */
export async function contactsUser(
  db: Db,
  privy: TestPrivy,
  change: ChangeDeps & { readonly screen?: ScreenAddresses } = {},
  overrides: Partial<RouteDeps> = {},
) {
  const wallet = await throwawayWallet();
  const privyUserId = newPrivyUserId();
  const user = await onboardedUser(db, privyUserId, wallet.address);
  const token = await privy.tokenFor(privyUserId);
  const screen = change.screen ?? screeningListing([]);
  const route = changeRoute(change);
  const setup = routeDeps(privy, db, { now: () => NOW, screen, ...overrides });
  const send = (body: unknown) => route(post('/api/contacts/changes', body, { token }), setup.deps);
  return { ...setup, wallet, user, token, route, send, screen };
}
