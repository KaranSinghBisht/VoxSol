import type { Address } from '@solana/kit';
import { addressBookHash, bookAfterChange, type AddressBookChange } from '@voxsol/solana/message';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { MessageSignature, Signed } from '@/features/signing/sign-steps';
import type { SigningFailure } from '@/features/signing/signing-failure';
import { base58Of } from '@/features/signing/wire-fields';
import type { SeenChange } from './book-memory';
import type { ChangeAnswer, ChangeProblem } from './contacts-api';
import type { BookChangeRequest } from './contract';
import type { BookEntry } from './verify-book';

/** One contact to add or remove. */
export interface BookEdit {
  readonly action: 'add' | 'remove';
  readonly name: string;
  readonly address: Address;
}

/** The next change, ready to sign: its number and the hash of the book after it. */
export interface PreparedChange extends BookEdit {
  readonly change: number;
  readonly bookAfter: string;
}

/**
 * The change `edit` makes to a verified book, computed before the tap that
 * signs it: hashing is asynchronous, and nothing may be awaited between the
 * tap and the passkey prompt. Null when the edit can't apply (a name in
 * use, a contact the book doesn't hold).
 */
export async function prepareChange(
  book: { readonly entries: readonly BookEntry[]; readonly change: number },
  edit: BookEdit,
): Promise<PreparedChange | null> {
  const after = bookAfterChange(book.entries, edit);
  if (after === null) return null;
  const bookAfter = await addressBookHash(after);
  if (bookAfter === null) return null;
  const { action, name, address } = edit;
  return { action, name, address, change: book.change + 1, bookAfter };
}

/**
 * `prepared`, if it is the next change to the book on screen. One made for
 * the book before it stays around for a moment, until the new one is hashed;
 * the server would refuse it, so it must not be offered or signed.
 */
export function nextChange(
  prepared: PreparedChange | null,
  { book, reloading }: { readonly book: { readonly change: number }; readonly reloading: boolean },
): PreparedChange | null {
  return !reloading && prepared?.change === book.change + 1 ? prepared : null;
}

export interface BookChangeDeps {
  /** useSigner's signMessage: the MFA prompt, the signature, its check. */
  readonly sign: (change: AddressBookChange) => Promise<Signed<MessageSignature>>;
  /** POST /api/contacts/changes. */
  readonly save: (request: BookChangeRequest) => Promise<ApiOutcome<ChangeAnswer>>;
  /** Told once the change is signed, while it is being saved. */
  readonly onSigned: () => void;
  /** Remembers a stored change, so this device never accepts an older book. */
  readonly remember: (seen: SeenChange) => void;
  readonly now: () => Date;
}

export type ChangeOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly step: 'sign'; readonly failure: SigningFailure }
  | { readonly ok: false; readonly step: 'save'; readonly problem: ChangeProblem };

function saveProblem(outcome: ApiOutcome<ChangeAnswer>): ChangeProblem {
  if (outcome.kind === 'ok') return outcome.value === 'saved' ? 'unavailable' : outcome.value;
  return outcome.kind === 'unavailable' && outcome.rateLimited ? 'slow_down' : 'unavailable';
}

/**
 * Signs one prepared change for the session's wallet and saves it. Call it
 * straight from the tap that approves: signing starts before anything is
 * awaited, so the passkey prompt opens inside that tap.
 */
export async function runBookChange(
  deps: BookChangeDeps,
  wallet: Address,
  prepared: PreparedChange,
): Promise<ChangeOutcome> {
  const { action, name, address, change, bookAfter } = prepared;
  const signedAt = deps.now().toISOString();
  const fields = { action, name, address, change, bookAfter, wallet, signedAt };
  const message: AddressBookChange = { kind: 'address_book_change', ...fields };
  const signed = await deps.sign(message);
  if (!signed.ok) return { ok: false, step: 'sign', failure: signed.failure };
  deps.onSigned();
  const outcome = await deps.save({ ...fields, signature: base58Of(signed.value.signature) });
  if (outcome.kind !== 'ok' || outcome.value !== 'saved') {
    return { ok: false, step: 'save', problem: saveProblem(outcome) };
  }
  deps.remember({ change, bookAfter });
  return { ok: true };
}
