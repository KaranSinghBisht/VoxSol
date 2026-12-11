import {
  containsAbbreviatedAddress,
  containsAddressLike as addressRun,
} from '@voxsol/intents/address';
import { contactNameProblem } from '@voxsol/intents/contact-name';

/**
 * True for a run of 32 or more base58 characters. The type is written here
 * so a published declaration imports nothing else, and the value stays the
 * bundled check.
 */
export const containsAddressLike: (text: string) => boolean = addressRun;

export class AddressLikeOutputError extends Error {
  override name = 'AddressLikeOutputError';
}

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const NOT_BASE58 = '[^1-9A-HJ-NP-Za-km-z]';

const ONE_BASE58_CHARACTER = new RegExp(`^${BASE58}$`);

/** U+2026 HORIZONTAL ELLIPSIS, the one character a short address may hold besides base58. */
const ELLIPSIS = '…';

/** The first 4 and last 4 characters of an address around an ellipsis: too short to be one. */
const SHORT_ADDRESS = new RegExp(`^${BASE58}{4}${ELLIPSIS}${BASE58}{4}$`);

/** A short address standing on its own in text, not glued to more base58 on either side. */
const SHORT_ADDRESS_IN_TEXT = new RegExp(
  `(^|${NOT_BASE58})(${BASE58}{4}${ELLIPSIS}${BASE58}{4})(?!${BASE58})`,
  'g',
);

export interface AddressGuardOptions {
  /**
   * Short addresses ("7xKX…gAsU") the text may show: those of the verified
   * recipients, and only on screen. Speech passes none.
   */
  readonly shortAddresses?: readonly string[];
  /**
   * Names of the verified recipients, which text and speech both say. Each
   * must pass the contact-name rule, which refuses any address in a name,
   * split up or abbreviated. The strict
   * scan then skips them, so a long real name such as
   * "AnantharamanVenkataramanKrishnan" is not taken for an address.
   */
  readonly names?: readonly string[];
}

/** How a screen shows a recipient's address: "7xKX…gAsU". */
export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}${ELLIPSIS}${address.slice(-4)}`;
}

function assertShortAddresses(shortAddresses: readonly string[]): void {
  for (const short of shortAddresses) {
    if (!SHORT_ADDRESS.test(short)) {
      throw new RangeError(`A short address is 4 base58 characters, "${ELLIPSIS}" and 4 more.`);
    }
  }
}

function assertNames(names: readonly string[]): void {
  for (const name of names) {
    if (contactNameProblem(name) !== null) {
      throw new RangeError('An allowed name must pass the contact-name rule.');
    }
  }
}

/** Blanks out the allowed short addresses, so only what remains is checked. */
function withoutShortAddresses(text: string, allowed: readonly string[]): string {
  return text.replace(SHORT_ADDRESS_IN_TEXT, (match: string, before: string, short: string) =>
    allowed.includes(short) ? `${before} ` : match,
  );
}

/** False outside the text, so a name at either end counts as standing on its own. */
function isBase58At(text: string, index: number): boolean {
  return ONE_BASE58_CHARACTER.test(text.charAt(index));
}

/** Blanks out `name` wherever it stands on its own, not glued to more base58 on either side. */
function withoutName(text: string, name: string): string {
  if (name === '') return text;
  let rest = text;
  for (let at = rest.indexOf(name); at >= 0; at = rest.indexOf(name, at + 1)) {
    const end = at + name.length;
    if (!isBase58At(rest, at - 1) && !isBase58At(rest, end)) {
      rest = `${rest.slice(0, at)} ${rest.slice(end)}`;
    }
  }
  return rest;
}

/** Blanks out the allowed names, longest first, so a shorter name never splits a longer one. */
function withoutNames(text: string, names: readonly string[]): string {
  const longestFirst = [...names].sort((a, b) => b.length - a.length);
  return longestFirst.reduce(withoutName, text);
}

/**
 * True if `text` holds anything address-like: a run of 32 or more base58
 * characters, or an abbreviated address other than exactly the allowed short
 * addresses. Separators are not ignored here: these are sentences of words,
 * and joined words could look like base58. Allowed names are skipped where
 * they stand on their own, since the contact-name rule checks them instead.
 */
export function holdsAddressLike(text: string, options: AddressGuardOptions = {}): boolean {
  const withoutShort = withoutShortAddresses(text, options.shortAddresses ?? []);
  const rest = withoutNames(withoutShort, options.names ?? []);
  return containsAddressLike(rest) || containsAbbreviatedAddress(rest);
}

/** Returns `text` unchanged, or throws if it holds anything address-like (see holdsAddressLike). */
export function assertNoAddressLike(text: string, options: AddressGuardOptions = {}): string {
  assertShortAddresses(options.shortAddresses ?? []);
  assertNames(options.names ?? []);
  if (holdsAddressLike(text, options)) {
    throw new AddressLikeOutputError('Refusing to output an address-like string.');
  }
  return text;
}
