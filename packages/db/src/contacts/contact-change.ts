import { ContactName } from '@voxsol/intents';
import * as z from 'zod';
import { Base58Signature, Moment, parseInput, SolanaAddress } from '../schemas.ts';
import { isBookName } from './book-name.ts';

/** What every signed change carries besides its action and name. */
const ChangeCommon = {
  /** 1 for the first change, then exactly one more than the book's latest. */
  changeNumber: z.int().min(1),
  address: SolanaAddress,
  /** Hex SHA-256 of the whole book after this change, which the route recomputed. */
  bookHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** The wallet that signed: must be the user's own verified wallet. */
  signer: SolanaAddress,
  /** The wallet's Ed25519 signature over the change, in base58. */
  signature: Base58Signature,
  /** When the user signed, as the signed message says. */
  signedAt: Moment,
};

/**
 * One signed change to a user's address book, as the user's wallet signed
 * it. Adding a name needs today's contact-name rule (ContactName from
 * @voxsol/intents). Removing one needs only the book format's frozen rule
 * (book-name.ts): a contact saved under an older, looser rule must stay
 * removable after the add rule tightens.
 */
const ContactChangeFields = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('add'), name: ContactName, ...ChangeCommon }),
  z.strictObject({
    action: z.literal('remove'),
    name: z.string().refine(isBookName),
    ...ChangeCommon,
  }),
]);

export type ContactChangeFields = z.input<typeof ContactChangeFields>;

declare const verifiedBrand: unique symbol;

/**
 * A change whose signature and book hash the route has checked. The only
 * way to make one is verifiedContactChange(), which a route calls after
 * @voxsol/solana/message has verified `signature` as `signer`'s over the
 * change and recomputed `bookHash` from the book as it would stand after
 * it. This package can check neither, so the type makes skipping that a
 * deliberate act instead of an accident.
 */
export type VerifiedContactChange = z.output<typeof ContactChangeFields> & {
  readonly [verifiedBrand]: true;
};

/**
 * Marks a change as verified. Call it only with the fields the
 * signed-message verifier accepted. It checks their shapes, not the
 * signature or the hash.
 */
export function verifiedContactChange(fields: ContactChangeFields): VerifiedContactChange {
  return parseInput(ContactChangeFields, fields) as VerifiedContactChange;
}

/** Re-checks a branded change at the function's door, so a cast can't smuggle in bad shapes. */
export function parseVerifiedChange(
  change: VerifiedContactChange,
): z.output<typeof ContactChangeFields> {
  return parseInput(ContactChangeFields, change);
}
