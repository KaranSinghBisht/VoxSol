/**
 * The one rule for contact names. ContactName parses the model's output with
 * it, and @voxsol/spoken-preview checks the recipient it reads out with it,
 * so a name that passes selection always passes confirmation, and a name one
 * refuses the other refuses too. contactNameKey is how two names are
 * compared for duplicates. This module has no dependencies besides
 * ./address, so `@voxsol/intents/contact-name` can be used without zod.
 */
import {
  containsAbbreviatedAddress,
  containsAddressFragment,
  containsHiddenAddress,
} from './address';

/**
 * Characters a reader can't see, or that start a new line: control and
 * format characters (newlines, zero-width spaces and joiners, bidi
 * controls, soft hyphens), every default-ignorable code point (Hangul
 * fillers U+115F, U+1160 and U+3164, variation selectors such as U+FE0F and
 * U+180B, U+17B4), the blank braille pattern U+2800, the Ogham space mark
 * U+1680, and the line and paragraph separators U+2028 and U+2029. Also
 * what isn't well-formed text: a lone surrogate (in this "u" pattern, each
 * one is its own code point in U+D800 to U+DFFF), and U+FFFD, the
 * replacement character every lone surrogate becomes in UTF-8, so
 * "Mum\uD800", "Mum\uDBFF" and "Mum\uFFFD" can never be three names with
 * one set of signed bytes.
 */
const HIDDEN_CHARACTER =
  /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u{2800}\u{1680}\u{2028}\u{2029}\u{D800}-\u{DFFF}\u{FFFD}]/u;

/** Six or more digits in any script, even with spaces, dots, dashes, plus signs, brackets, underscores, slashes, commas or format characters between them. */
const LONG_DIGIT_RUN = /\p{Nd}(?:[\s().,+/_\p{Pd}\p{Cf}]*\p{Nd}){5,}/u;

export const MAX_CONTACT_NAME_LENGTH = 64;

/** Why a name is not a valid contact name, in the order the rule checks. */
export const CONTACT_NAME_PROBLEMS = [
  'empty',
  'too_long',
  'hidden_character',
  'address',
  'long_number',
  'mixed_scripts',
  'not_normalized',
] as const;

export type ContactNameProblem = (typeof CONTACT_NAME_PROBLEMS)[number];

/**
 * The one visible use of a default-ignorable character: U+FE0F right after
 * an emoji, which asks for its colour form (phones type a red heart that
 * way). Anywhere else it hides between letters.
 */
const EMOJI_PRESENTATION = /(?<=\p{Extended_Pictographic})\u{FE0F}/gu;

export function containsHiddenCharacter(text: string): boolean {
  return HIDDEN_CHARACTER.test(text.replace(EMOJI_PRESENTATION, ''));
}

export function containsLongDigitRun(text: string): boolean {
  return LONG_DIGIT_RUN.test(text);
}

/**
 * The scripts a name may be written in, one at a time. A letter belongs to
 * every group whose pattern it matches; Japanese, Chinese and Korean names
 * mix Han with their own scripts, so those combinations count as one
 * (Unicode TR 39's single-script equivalents). A letter in none of these
 * is "other". Letters of the Common and Inherited scripts (such as the
 * Katakana-Hiragana prolonged sound mark) belong with any script.
 */
const SCRIPT_GROUPS: readonly (readonly [string, RegExp])[] = [
  ['Latin', /\p{Script=Latin}/u],
  ['Cyrillic', /\p{Script=Cyrillic}/u],
  ['Greek', /\p{Script=Greek}/u],
  ['Armenian', /\p{Script=Armenian}/u],
  ['Georgian', /\p{Script=Georgian}/u],
  ['Hebrew', /\p{Script=Hebrew}/u],
  ['Arabic', /\p{Script=Arabic}/u],
  ['Devanagari', /\p{Script=Devanagari}/u],
  ['Bengali', /\p{Script=Bengali}/u],
  ['Gurmukhi', /\p{Script=Gurmukhi}/u],
  ['Gujarati', /\p{Script=Gujarati}/u],
  ['Oriya', /\p{Script=Oriya}/u],
  ['Tamil', /\p{Script=Tamil}/u],
  ['Telugu', /\p{Script=Telugu}/u],
  ['Kannada', /\p{Script=Kannada}/u],
  ['Malayalam', /\p{Script=Malayalam}/u],
  ['Thai', /\p{Script=Thai}/u],
  ['Japanese', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['Chinese', /[\p{Script=Han}\p{Script=Bopomofo}]/u],
  ['Korean', /[\p{Script=Han}\p{Script=Hangul}]/u],
];

const LETTER = /\p{L}/u;
const ANY_SCRIPT = /[\p{Script=Common}\p{Script=Inherited}]/u;

function groupsOf(letter: string): string[] {
  const groups = SCRIPT_GROUPS.filter(([, pattern]) => pattern.test(letter)).map(([name]) => name);
  return groups.length > 0 ? groups : ['other'];
}

/**
 * True if `name` has letters from more than one script, digits, spaces and
 * punctuation aside: "Mummy" with a Cyrillic "у" in it, but also "Papa जी".
 * Any single script is allowed.
 */
export function mixesScripts(name: string): boolean {
  let shared: string[] | null = null;
  for (const char of name) {
    if (!LETTER.test(char) || ANY_SCRIPT.test(char)) continue;
    const groups = groupsOf(char);
    shared = shared === null ? groups : shared.filter((group) => groups.includes(group));
    if (shared.length === 0) return true;
  }
  return false;
}

/**
 * Characters that look like a Latin letter, after lowercasing, mapped to
 * it. Partial: the well-known pairs only (Unicode TR 39's confusables hold
 * thousands).
 *
 * Within Latin: a capital I looks like a small l, and lowercasing makes it
 * an i, so i, l, the digit 1 and the bar all fold to l ("AIex" is "Alex");
 * the digit 0 folds to o ("R0hit" is "Rohit"). The price: names that differ
 * only by i and l ("Mili" and "Mill") count as one, and the second is
 * refused as in use. "rn" is not folded into "m": real names would collide
 * (Karna and Kama, Arnav and Amav).
 *
 * Cyrillic and Greek: chosen by how the capital looks where the small
 * letter differs, since names start with one, so "Мама" in Cyrillic and
 * "Mama" in Latin count as one name.
 */
const LOOKALIKES: Readonly<Record<string, string>> = {
  i: 'l',
  '1': 'l',
  '|': 'l',
  '0': 'o',
  ı: 'l',
  а: 'a',
  в: 'b',
  ь: 'b',
  с: 'c',
  ԁ: 'd',
  е: 'e',
  ё: 'e',
  һ: 'h',
  н: 'h',
  і: 'l',
  ї: 'l',
  ј: 'j',
  к: 'k',
  ӏ: 'l',
  м: 'm',
  о: 'o',
  р: 'p',
  ԛ: 'q',
  ѕ: 's',
  т: 't',
  у: 'y',
  ў: 'y',
  ԝ: 'w',
  х: 'x',
  α: 'a',
  β: 'b',
  γ: 'y',
  ε: 'e',
  ζ: 'z',
  η: 'h',
  ι: 'l',
  κ: 'k',
  μ: 'm',
  ν: 'n',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'y',
  χ: 'x',
  ω: 'w',
};

/** Spaces of any kind and the invisible characters a name may not hold. */
const SPACING_AND_HIDDEN = /[\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;

/**
 * The form two contact names are compared in: as ContactName normalizes a
 * name (NFKC, trimmed), then without case, spacing or invisible characters,
 * and with the look-alikes above folded. Speech names a contact without its
 * address, so "Ravi Kumar", "ravikumar", "AIex" beside "Alex" and "Ravi
 * Kumar" with a Cyrillic "а" must never be two contacts each. Partial by
 * design: the table holds the well-known confusions, not Unicode's list.
 */
export function contactNameKey(name: string): string {
  const folded = name.normalize('NFKC').trim().toLowerCase().replace(SPACING_AND_HIDDEN, '');
  return Array.from(folded, (char) => LOOKALIKES[char] ?? char).join('');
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
  if (mixesScripts(name)) return 'mixed_scripts';
  return null;
}

/**
 * Why `name` is not a valid contact name, or null if it is one. A valid name
 * is 1 to 64 characters in the form ContactName gives it (NFKC-normalized and
 * trimmed) and holds no control or invisible character, no phone or account
 * number, no letters from two scripts (see mixesScripts), and no address: neither one split up by separators (see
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
