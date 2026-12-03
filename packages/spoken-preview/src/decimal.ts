import type { TokenRounding } from './types';

/**
 * Exact decimal arithmetic for token amounts. Rounding happens on the integer
 * base units themselves; Intl only groups a whole number given as a bigint
 * and supplies the decimal separator, so no browser's rounding support
 * (Intl's roundingMode arrived in Firefox only in 116) can change an amount.
 */

/** Indian digit grouping in both languages, as the rupee amounts use: "1,25,000". */
const GROUPING_LOCALE = 'en-IN';

/** Only ever formats a bigint: Intl groups its exact digits and has nothing to round. */
const WHOLE_NUMBER = new Intl.NumberFormat(GROUPING_LOCALE, { useGrouping: true });

function readDecimalSeparator(): string {
  const parts = new Intl.NumberFormat(GROUPING_LOCALE).formatToParts(0.5);
  const separator = parts.find((part) => part.type === 'decimal');
  if (separator === undefined) {
    throw new Error(`Intl gave no decimal separator for ${GROUPING_LOCALE}.`);
  }
  return separator.value;
}

const DECIMAL_SEPARATOR = readDecimalSeparator();

/**
 * Groups the whole part of an exact decimal string and keeps its fraction as
 * written: "125000.5" gives "1,25,000.5". Throws if grouping changed a digit.
 */
export function groupDecimal(decimal: string): string {
  const [whole = '', fraction] = decimal.split('.');
  const grouped = WHOLE_NUMBER.format(BigInt(whole));
  if (grouped.replace(/[^0-9]/g, '') !== whole) {
    throw new Error('Digit grouping changed the digits of an amount.');
  }
  return fraction === undefined ? grouped : `${grouped}${DECIMAL_SEPARATOR}${fraction}`;
}

/** Significant digits speech keeps below 1,000 tokens. */
const SPOKEN_SIGNIFICANT_DIGITS = 4;

/** From this many tokens up, speech says whole tokens. */
const WHOLE_TOKENS_FROM = 1000n;

/** 10^exponent, built from digits: `**` on a bigint breaks under transpilers that rewrite it to Math.pow. */
const pow10 = (exponent: number): bigint => BigInt(`1${'0'.repeat(exponent)}`);

/** The step speech rounds to: one whole token from 1,000 up, else the 4th significant digit. */
function speechStep(baseUnits: bigint, decimals: number): bigint {
  const oneToken = pow10(decimals);
  if (baseUnits >= WHOLE_TOKENS_FROM * oneToken) return oneToken;
  const digits = baseUnits.toString().length;
  return digits > SPOKEN_SIGNIFICANT_DIGITS ? pow10(digits - SPOKEN_SIGNIFICANT_DIGITS) : 1n;
}

/**
 * Rounds base units to the figure speech says, in integer arithmetic: at
 * most 4 significant digits below 1,000 tokens and whole tokens from 1,000
 * up, `up` or `down` as told. 1000.01 SOL rounds up to 1001 SOL; a result
 * equal to the input means speech can say the amount exactly.
 */
export function roundForSpeech(
  baseUnits: bigint,
  decimals: number,
  rounding: TokenRounding,
): bigint {
  const step = speechStep(baseUnits, decimals);
  const remainder = baseUnits % step;
  if (remainder === 0n) return baseUnits;
  return rounding === 'up' ? baseUnits - remainder + step : baseUnits - remainder;
}
