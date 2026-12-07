import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS, tokenForMint, type TokenSymbol } from '@voxsol/intents/tokens';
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

/** The symbol and decimals the token registry gives a mint. */
interface RegisteredToken {
  readonly symbol: TokenSymbol;
  readonly decimals: number;
}

/**
 * Looks the amount's mint up in the token registry, the only source of
 * symbols and decimals. Validation refuses an unknown mint before this runs,
 * so the error here only stops a caller that skipped it.
 */
function registeredToken(amount: TokenAmount): RegisteredToken {
  const symbol = tokenForMint(amount.mint);
  if (symbol === null) throw new RangeError('The mint is not in the token registry.');
  return { symbol, decimals: TOKENS[symbol].decimals };
}

/** The exact amount with grouped digits, before the output guard: "1,000.01 SOL". */
export function exactAmountText(amount: TokenAmount): string {
  const { symbol, decimals } = registeredToken(amount);
  const digits = baseUnitsToDecimal(amount.baseUnits, decimals);
  return `${groupDecimal(digits)} ${symbol}`;
}

/** The figure speech says, rounded in integer arithmetic, before the output guard. */
export function spokenFigure(
  amount: TokenAmount,
  lang: Language,
  rounding: TokenRounding,
): SpokenFigure {
  const { symbol, decimals } = registeredToken(amount);
  const rounded = roundForSpeech(amount.baseUnits, decimals, rounding);
  const digits = baseUnitsToDecimal(rounded, decimals);
  return {
    words: `${digitsToWords(digits, lang)} ${spokenTicker(symbol, lang)}`,
    exact: rounded === amount.baseUnits,
  };
}

/** The bound a rounded figure needs: "at most" when rounded up, "at least" when rounded down. */
export function boundWords(rounding: TokenRounding, lang: Language): string {
  return rounding === 'up' ? PHRASES[lang].atMost : PHRASES[lang].atLeast;
}

/**
 * The exact amount for screens, with Indian grouping and trailing zeros
 * trimmed: "1,000.01 SOL", "1,25,000 USDC", "0.000005 SOL". The symbol and
 * decimals come from the token registry: 1,000,000 base units of the USDC
 * mint always read "1 USDC".
 */
export function formatTokenAmount(amount: TokenAmount): string {
  assertTokenAmount(amount, 'amount', true);
  return assertNoAddressLike(exactAmountText(amount));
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
  assertTokenAmount(amount, 'amount', true);
  assertLanguage(lang);
  assertRounding(rounding);
  const figure = spokenFigure(amount, lang, rounding);
  const words = figure.exact ? figure.words : `${boundWords(rounding, lang)} ${figure.words}`;
  return assertNoAddressLike(words);
}
