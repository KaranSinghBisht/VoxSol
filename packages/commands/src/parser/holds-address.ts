import { mentionsAddress } from './address';
import { isKnownWord } from './classify';

/**
 * True if a command holds anything shaped like a Solana address, by the
 * very check the parser refuses it with (address.ts): a full one, a
 * shortened one, one hidden in a word or read out in chunks. For callers
 * that must hold any other resolver to the same rule, such as the voice
 * routes, whatever stands in for the parser later.
 */
export function holdsAddress(text: string): boolean {
  return mentionsAddress(text, isKnownWord);
}
