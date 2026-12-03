/**
 * The one rule for contact names. ContactName parses the model's output with
 * it, and @voxsol/spoken-preview checks the recipient it reads out with it,
 * so a name that passes selection always passes confirmation, and a name one
 * refuses the other refuses too. This module has no dependencies besides
 * ./address, so `@voxsol/intents/contact-name` can be used without zod.
 */
import {
  containsAbbreviatedAddress,
  containsAddressFragment,
  containsHiddenAddress,
} from './address';

/** Control and format characters: newlines, zero-width spaces and joiners, bidi controls, soft hyphens. */
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}]/u;

/** Six or more digits in any script, even with spaces, dots, dashes, plus signs or brackets between them. */
const LONG_DIGIT_RUN = /\p{Nd}(?:[\s().+\p{Pd}]*\p{Nd}){5,}/u;

export const MAX_CONTACT_NAME_LENGTH = 64;

/** Why a name is not a valid contact name, in the order the rule checks. */
export const CONTACT_NAME_PROBLEMS = [
  'empty',
  'too_long',
  'hidden_character',
  'address',
  'long_number',
  'not_normalized',
] as const;

export type ContactNameProblem = (typeof CONTACT_NAME_PROBLEMS)[number];

export function containsHiddenCharacter(text: string): boolean {
  return HIDDEN_CHARACTER.test(text);
}

export function containsLongDigitRun(text: string): boolean {
  return LONG_DIGIT_RUN.test(text);
}

/** A whole address however it is split up, a readable piece of one, or an abbreviated one. */
function holdsAnAddress(name: string): boolean {
  return (
    containsHiddenAddress(name) || containsAddressFragment(name) || containsAbbreviatedAddress(name)
  );
}

/** The first rule a name in normal form breaks, or null. */
function problemOfNormalized(name: string): ContactNameProblem | null {
  if (name === '') return 'empty';
  // Stop here on an overlong name, so the checks below never scan a huge string.
  if (name.length > MAX_CONTACT_NAME_LENGTH) return 'too_long';
  if (containsHiddenCharacter(name)) return 'hidden_character';
  if (holdsAnAddress(name)) return 'address';
  if (containsLongDigitRun(name)) return 'long_number';
  return null;
}

/**
 * Why `name` is not a valid contact name, or null if it is one. A valid name
 * is 1 to 64 characters in the form ContactName gives it (NFKC-normalized and
 * trimmed) and holds no control or invisible character, no phone or account
 * number, and no address: neither one split up by separators (see
 * containsHiddenAddress), nor a piece of one a reader would recognize (20 or
 * more address-looking characters with a digit, see containsAddressFragment),
 * nor an abbreviated one such as "7xKX...gAsU". Long real names such as
 * "AnantharamanVenkataramanKrishnan" pass: they have no digit and do not
 * decode to an address. This is an input-quality filter, not proof that
 * the contact exists: only the signed address-book lookup can establish that.
 */
export function contactNameProblem(name: string): ContactNameProblem | null {
  const normalized = name.normalize('NFKC').trim();
  return problemOfNormalized(normalized) ?? (normalized === name ? null : 'not_normalized');
}
