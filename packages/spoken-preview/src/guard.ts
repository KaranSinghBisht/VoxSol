import { containsAddressLike } from '@voxsol/intents/address';

export { containsAddressLike };

export class AddressLikeOutputError extends Error {
  override name = 'AddressLikeOutputError';
}

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const NOT_BASE58 = '[^1-9A-HJ-NP-Za-km-z]';

/** U+2026 HORIZONTAL ELLIPSIS, the one character a short address may hold besides base58. */
const ELLIPSIS = '…';

/** The first 4 and last 4 characters of an address around an ellipsis: too short to be one. */
const SHORT_ADDRESS = new RegExp(`^${BASE58}{4}${ELLIPSIS}${BASE58}{4}$`);

/** A short address standing on its own in text, not glued to more base58 on either side. */
const SHORT_ADDRESS_IN_TEXT = new RegExp(
  `(^|${NOT_BASE58})(${BASE58}{4}${ELLIPSIS}${BASE58}{4})(?!${BASE58})`,
  'g',
);

/** Base58 on both sides of two or more dots, which is what NFKC makes of an ellipsis. */
const ABBREVIATED_ADDRESS = new RegExp(`${BASE58}\\.{2,}${BASE58}`);

export interface AddressGuardOptions {
  /**
   * Short addresses ("7xKX…gAsU") the text may show: those of the verified
   * recipients, and only on screen. Speech passes none.
   */
  readonly shortAddresses?: readonly string[];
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

/** Blanks out the allowed short addresses, so only what remains is checked. */
function withoutAllowed(text: string, allowed: readonly string[]): string {
  return text.replace(SHORT_ADDRESS_IN_TEXT, (match: string, before: string, short: string) =>
    allowed.includes(short) ? `${before} ` : match,
  );
}

/**
 * True if `text` holds anything address-like: a run of 32 or more base58
 * characters, or an abbreviated address other than exactly the allowed short
 * addresses. Separators are not ignored here: these are sentences of words,
 * and joined words could look like base58.
 */
export function holdsAddressLike(text: string, allowed: readonly string[] = []): boolean {
  const rest = withoutAllowed(text, allowed);
  return containsAddressLike(rest) || ABBREVIATED_ADDRESS.test(rest.normalize('NFKC'));
}

/** Returns `text` unchanged, or throws if it holds anything address-like (see holdsAddressLike). */
export function assertNoAddressLike(text: string, options: AddressGuardOptions = {}): string {
  const allowed = options.shortAddresses ?? [];
  assertShortAddresses(allowed);
  if (holdsAddressLike(text, allowed)) {
    throw new AddressLikeOutputError('Refusing to output an address-like string.');
  }
  return text;
}
