import { describeBalanceDiffWith } from './balance-diff';
import { formatTokenAmountFrom, tokenAmountToWordsFrom } from './token-amount';
import { registryFromList, type TokenListEntry } from './token-list';
import type { BalanceDiff, Language, PreviewMode, TokenAmount, TokenRounding } from './types';

/** The three readers that use a token list, bound to one list for their whole life. */
export interface Describer {
  describeBalanceDiff(input: BalanceDiff, lang: Language, mode: PreviewMode): string;
  formatTokenAmount(amount: TokenAmount): string;
  tokenAmountToWords(amount: TokenAmount, lang: Language, rounding: TokenRounding): string;
}

/**
 * A describer bound to `list`. The list is checked here. After that, an
 * unknown mint throws, and a call cannot pass a symbol or decimals.
 */
export function createDescriber(list: readonly TokenListEntry[]): Describer {
  const registry = registryFromList(list);
  return Object.freeze({
    describeBalanceDiff(input: BalanceDiff, lang: Language, mode: PreviewMode): string {
      return describeBalanceDiffWith(registry, input, lang, mode);
    },
    formatTokenAmount(amount: TokenAmount): string {
      return formatTokenAmountFrom(registry, amount);
    },
    tokenAmountToWords(amount: TokenAmount, lang: Language, rounding: TokenRounding): string {
      return tokenAmountToWordsFrom(registry, amount, lang, rounding);
    },
  });
}
