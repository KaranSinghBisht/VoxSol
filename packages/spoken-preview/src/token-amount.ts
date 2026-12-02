import { assertNoAddressLike } from './guard';
import { digitsToWords, formatTokenDigits } from './numbers';
import { assertTicker, spokenTicker, type Ticker } from './tickers';
import {
  assertLanguage,
  assertRounding,
  nonNegative,
  type Language,
  type TokenRounding,
} from './types';

/**
 * A token amount for screens, with Indian grouping: "0.5 SOL", "1,25,000 USDC".
 * Keeps 4 significant digits below 1,000 and whole tokens from 1,000 up.
 */
export function formatTokenAmount(
  amount: number,
  symbol: Ticker,
  rounding: TokenRounding = 'nearest',
): string {
  assertTicker(symbol);
  assertRounding(rounding);
  const digits = formatTokenDigits(nonNegative(amount, 'amount'), rounding, true);
  return assertNoAddressLike(`${digits} ${symbol}`);
}

/**
 * A token amount in words: "zero point five Sol", "इकतालीस दशमलव दो यू एस डी सी".
 * Rounds the same way as formatTokenAmount.
 */
export function tokenAmountToWords(
  amount: number,
  symbol: Ticker,
  lang: Language,
  rounding: TokenRounding = 'nearest',
): string {
  assertTicker(symbol);
  assertLanguage(lang);
  assertRounding(rounding);
  const digits = formatTokenDigits(nonNegative(amount, 'amount'), rounding, false);
  return assertNoAddressLike(`${digitsToWords(digits, lang)} ${spokenTicker(symbol, lang)}`);
}
