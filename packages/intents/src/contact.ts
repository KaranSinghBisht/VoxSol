import { z } from 'zod';
import { containsHiddenAddress } from './address';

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
 * A contact name as the user said it, for code to look up in the signed
 * address book; the model never produces addresses. This is an input-quality
 * filter, not proof that the contact exists: only the signed address-book
 * lookup can establish that. It rejects names that hold an address (even one
 * split up by separators or invisible marks), a phone or account number, or
 * control and invisible characters.
 */
export const ContactName = z
  .string()
  .normalize('NFKC')
  .trim()
  .min(1)
  // Stop here on an overlong name, so the checks below never scan a huge string.
  .max(MAX_CONTACT_NAME_LENGTH, { abort: true })
  .refine((name) => !containsHiddenCharacter(name), {
    error: 'Use a plain name, without control or invisible characters.',
  })
  .refine((name) => !containsHiddenAddress(name), {
    error: 'Use the name of a saved contact, never an address.',
  })
  .refine((name) => !containsLongDigitRun(name), {
    error: 'Use the name of a saved contact, never a phone or account number.',
  })
  .describe(
    'The name of a saved contact, as the user said it, for example "Mom". Never an address, phone number or account number.',
  );

export type ContactName = z.infer<typeof ContactName>;
