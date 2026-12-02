import { z } from 'zod';
import { containsAddressLike } from './address';

/** Control and format characters: newlines, zero-width spaces and joiners, bidi controls, soft hyphens. */
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}]/u;

/** Six or more digits in any script, even with spaces, dots, dashes, plus signs or brackets between them. */
const LONG_DIGIT_RUN = /\p{Nd}(?:[\s().+\p{Pd}]*\p{Nd}){5,}/u;

const MAX_CONTACT_NAME_LENGTH = 64;

export function containsHiddenCharacter(text: string): boolean {
  return HIDDEN_CHARACTER.test(text);
}

export function containsLongDigitRun(text: string): boolean {
  return LONG_DIGIT_RUN.test(text);
}

/**
 * The name of a contact the user saved and signed. The model never produces
 * addresses: code resolves this name against the signed address book.
 */
export const ContactName = z
  .string()
  .normalize('NFKC')
  .trim()
  .min(1)
  .max(MAX_CONTACT_NAME_LENGTH)
  .refine((name) => !containsHiddenCharacter(name), {
    error: 'Use a plain name, without control or invisible characters.',
  })
  .refine((name) => !containsAddressLike(name, { ignoreSeparators: true }), {
    error: 'Use the name of a saved contact, never an address.',
  })
  .refine((name) => !containsLongDigitRun(name), {
    error: 'Use the name of a saved contact, never a phone or account number.',
  })
  .describe(
    'The name of a saved contact, as the user said it, for example "Mom". Never an address, phone number or account number.',
  );

export type ContactName = z.infer<typeof ContactName>;
