/** The first and last four characters of an address, when it is long enough to split. */
export interface AddressEnds {
  readonly first: string;
  readonly last: string;
}

/**
 * What the visitor should compare after pasting. Shorter than eight
 * characters has no separate ends, so the screen asks them to check the
 * whole address instead of inventing a split.
 */
export function addressEnds(address: string): AddressEnds | null {
  if (address.length < 8) return null;
  return { first: address.slice(0, 4), last: address.slice(-4) };
}
