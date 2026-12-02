import { containsAddressLike } from '@voxsol/intents/address';

export { containsAddressLike };

export class AddressLikeOutputError extends Error {
  override name = 'AddressLikeOutputError';
}

/**
 * Returns `text` unchanged, or throws if it holds an address-like string.
 * Previews never show or say addresses. Separators are not ignored here:
 * these are sentences of words, and joined words could look like base58.
 */
export function assertNoAddressLike(text: string): string {
  if (containsAddressLike(text)) {
    throw new AddressLikeOutputError('Refusing to output an address-like string.');
  }
  return text;
}
