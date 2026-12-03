import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { groupDecimal, roundForSpeech } from './decimal';
import { assertNoAddressLike } from './guard';
import { digitsToWords } from './numbers';
import { PHRASES } from './phrases';
import { spokenTicker } from './tickers';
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

/** The exact amount with grouped digits, unchecked: "1,000.01 SOL". */
export function exactAmountText(amount: TokenAmount): string {
  const digits = baseUnitsToDecimal(amount.baseUnits, amount.decimals);
  return `${groupDecimal(digits)} ${amount.symbol}`;
}

/** The figure speech says, rounded in integer arithmetic, unchecked. */
export function spokenFigure(
  amount: TokenAmount,
  lang: Language,
  rounding: TokenRounding,
): SpokenFigure {
  const rounded = roundForSpeech(amount.baseUnits, amount.decimals, rounding);
  const digits = baseUnitsToDecimal(rounded, amount.decimals);
  return {
    words: `${digitsToWords(digits, lang)} ${spokenTicker(amount.symbol, lang)}`,
    exact: rounded === amount.baseUnits,
  };
}

/** The bound a rounded figure needs: "at most" when rounded up, "at least" when rounded down. */
export function boundWords(rounding: TokenRounding, lang: Language): string {
  return rounding === 'up' ? PHRASES[lang].atMost : PHRASES[lang].atLeast;
}

/**
 * The exact amount for screens, with Indian grouping and trailing zeros
 * trimmed: "1,000.01 SOL", "1,25,000 USDC", "0.000005 SOL".
 */
export function formatTokenAmount(amount: TokenAmount): string {
  assertTokenAmount(amount, 'amount', true);
  return assertNoAddressLike(exactAmountText(amount));
}

/**
 * A token amount in words, for speech: "zero point five Sol". Speech keeps
 * at most 4 significant digits below 1,000 tokens and whole tokens from
 * 1,000 up, so a figure that had to be rounded says which way: rounded `up`,
 * 1000.01 SOL reads "at most one thousand one Sol"; rounded `down`, it reads
 * "at least one thousand Sol".
 */
export function tokenAmountToWords(
  amount: TokenAmount,
  lang: Language,
  rounding: TokenRounding,
): string {
  assertTokenAmount(amount, 'amount', true);
  assertLanguage(lang);
  assertRounding(rounding);
  const figure = spokenFigure(amount, lang, rounding);
  const words = figure.exact ? figure.words : `${boundWords(rounding, lang)} ${figure.words}`;
  return assertNoAddressLike(words);
}
