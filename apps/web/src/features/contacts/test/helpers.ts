import {
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  signBytes,
  type Address,
} from '@solana/kit';
import {
  addressBookHash,
  bookAfterChange,
  buildSignedMessage,
  type BookContact,
} from '@voxsol/solana/message';
import { base58Of } from '@/features/signing/wire-fields';
import type { BookMemory, SeenChange } from '../book-memory';
import type { BookResponse, ServedChange } from '../contract';

/** A valid address made of one repeated byte: nobody's wallet. */
export const addressOf = (byte: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(byte));

export const SIGNED_AT = '2026-12-07T10:15:30.000Z';

/** A throwaway Ed25519 key made for the test: never anyone's wallet. */
export async function throwawayWallet() {
  const keys = await generateKeyPair();
  return { keys, address: await getAddressFromPublicKey(keys.publicKey) };
}

export type TestWallet = Awaited<ReturnType<typeof throwawayWallet>>;

/** A change as the server returns it, signed by `signer` for `wallet`. */
export async function servedChange(
  fields: Omit<ServedChange, 'signature' | 'signedAt'> & { readonly signedAt?: string },
  signer: TestWallet,
  wallet: Address = signer.address,
): Promise<ServedChange> {
  const signedAt = fields.signedAt ?? SIGNED_AT;
  const message = {
    ...fields,
    kind: 'address_book_change',
    wallet,
    signedAt,
  } as Parameters<typeof buildSignedMessage>[0];
  const built = buildSignedMessage(message);
  if (!built.ok) throw new Error(built.problem);
  const signature = base58Of(await signBytes(signer.keys.privateKey, built.value));
  return { ...fields, signedAt, signature };
}

type Edit = { readonly action: 'add' | 'remove' } & BookContact;

/**
 * The book `edits` leave, each a change signed by `signer`, as the server
 * would serve it: the contacts and the latest change.
 */
export async function servedBook(
  edits: readonly Edit[],
  signer: TestWallet,
): Promise<BookResponse> {
  let contacts: BookContact[] = [];
  let latest: ServedChange | null = null;
  for (const [index, edit] of edits.entries()) {
    const after = bookAfterChange(contacts, edit);
    if (after === null) throw new Error('the edit does not apply');
    const bookAfter = await addressBookHash(after);
    if (bookAfter === null) throw new Error('no hash');
    latest = await servedChange({ ...edit, change: index + 1, bookAfter }, signer);
    contacts = after;
  }
  return { contacts, latestChange: latest };
}

/** A memory in a map, as one device's local storage would hold it. */
export function memoryMap(): BookMemory & { readonly seen: Map<string, SeenChange> } {
  const seen = new Map<string, SeenChange>();
  return {
    seen,
    read: (wallet) => seen.get(wallet) ?? null,
    write: (wallet, change) => {
      seen.set(wallet, change);
    },
  };
}
