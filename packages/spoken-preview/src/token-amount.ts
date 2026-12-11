import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { groupDecimal, roundForSpeech } from './decimal';
import { assertNoAddressLike } from './guard';
import { digitsToWords } from './numbers';
import { PHRASES } from './phrases';
import { DEFAULT_REGISTRY, registeredToken, type TokenRegistry } from './registry';
import {
  assertLanguage,
  assertRounding,
  type Language,
  type TokenAmount,
  type TokenRounding,
} from './types';
import { assertTokenAmount } from './validate';

/** What speech says for an amount: the figure in words, and whether it is the exact amount. */
export interface SpokenFigure {
  readonly words: string;
  readonly exact: boolean;
}

/** The exact amount with grouped digits, before the output guard: "1,000.01 SOL". */
export function exactAmountText(registry: TokenRegistry, amount: TokenAmount): string {
  const { symbol, decimals } = registeredToken(registry, amount.mint);
  const digits = baseUnitsToDecimal(amount.baseUnits, decimals);
  return `${groupDecimal(digits)} ${symbol}`;
}

/** The figure speech says, rounded in integer arithmetic, before the output guard. */
export function spokenFigure(
  registry: TokenRegistry,
  amount: TokenAmount,
  lang: Language,
  rounding: TokenRounding,
): SpokenFigure {
  const { decimals, spoken } = registeredToken(registry, amount.mint);
  const rounded = roundForSpeech(amount.baseUnits, decimals, rounding);
  const digits = baseUnitsToDecimal(rounded, decimals);
  return {
    words: `${digitsToWords(digits, lang)} ${spoken[lang]}`,
    exact: rounded === amount.baseUnits,
  };
}

/** The bound a rounded figure needs: "at most" when rounded up, "at least" when rounded down. */
export function boundWords(rounding: TokenRounding, lang: Language): string {
  return rounding === 'up' ? PHRASES[lang].atMost : PHRASES[lang].atLeast;
}

/** The same screen amount, read from `registry` instead of the built-in list. */
export function formatTokenAmountFrom(registry: TokenRegistry, amount: TokenAmount): string {
  assertTokenAmount(amount, 'amount', true, registry);
  return assertNoAddressLike(exactAmountText(registry, amount));
}

/**
 * The exact amount for screens, with Indian grouping and trailing zeros
 * trimmed: "1,000.01 SOL", "1,25,000 USDC", "0.000005 SOL". The symbol and
 * decimals come from the token registry: 1,000,000 base units of the USDC
 * mint always read "1 USDC".
 */
export function formatTokenAmount(amount: TokenAmount): string {
  return formatTokenAmountFrom(DEFAULT_REGISTRY, amount);
}

/** The same spoken amount, read from `registry` instead of the built-in list. */
export function tokenAmountToWordsFrom(
  registry: TokenRegistry,
  amount: TokenAmount,
  lang: Language,
  rounding: TokenRounding,
): string {
  assertTokenAmount(amount, 'amount', true, registry);
  assertLanguage(lang);
  assertRounding(rounding);
  const figure = spokenFigure(registry, amount, lang, rounding);
  const words = figure.exact ? figure.words : `${boundWords(rounding, lang)} ${figure.words}`;
  return assertNoAddressLike(words);
}

/**
 * A token amount in words, for speech: "zero point five Sol". Speech keeps
 * at most 4 significant digits below 1,000 tokens and whole tokens from
 * 1,000 up, so a figure that had to be rounded says which way: rounded `up`,
 * 1000.01 SOL reads "at most one thousand and one Sol"; rounded `down`, it reads
 * "at least one thousand Sol".
 */
export function tokenAmountToWords(
  amount: TokenAmount,
  lang: Language,
  rounding: TokenRounding,
): string {
  return tokenAmountToWordsFrom(DEFAULT_REGISTRY, amount, lang, rounding);
}
