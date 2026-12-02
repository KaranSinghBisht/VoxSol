/**
 * A run of 32 or more base58 characters. Solana addresses are 32 to 44 of
 * them, and any longer run (a signature, a secret key) contains one.
 * This is the only copy of the pattern: spoken-preview imports it from here.
 */
const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]{32,}/;

/** Whitespace (newlines included), dashes, and format characters such as soft hyphens and zero-width spaces. */
const SEPARATORS = /[\s\p{Pd}\p{Cf}]/gu;

export interface AddressCheckOptions {
  /** Also catch an address broken up by separators, as in "7xKX tg2C-W87d…". */
  readonly ignoreSeparators?: boolean;
}

/** True if `text` holds something shaped like a Solana address, after NFKC normalization. */
export function containsAddressLike(text: string, options: AddressCheckOptions = {}): boolean {
  const normalized = text.normalize('NFKC');
  const candidate = options.ignoreSeparators ? normalized.replace(SEPARATORS, '') : normalized;
  return BASE58_RUN.test(candidate);
}
