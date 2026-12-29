import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import * as z from 'zod';
import { ALLOWANCE_TOKENS } from '../constants';
import { maxFund } from './reserve';
import type { SizedAllowance } from '../sizing';

const WHOLE = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/);

export interface AmountText {
  readonly sol: string;
  readonly usdc: string;
  readonly usdt: string;
}

export const EMPTY_AMOUNTS: AmountText = { sol: '', usdc: '', usdt: '' };

export interface AmountField {
  readonly symbol: 'SOL' | 'USDC' | 'USDT';
  readonly most: string;
  readonly mostBase: bigint;
  readonly priceMinor: bigint;
  readonly decimals: number;
}

export interface HeldAmounts {
  readonly SOL: bigint;
  readonly USDC: bigint;
  readonly USDT: bigint;
}

function decimalsOf(symbol: AmountField['symbol']): number {
  const found = ALLOWANCE_TOKENS.find((token) => token.symbol === symbol);
  if (found === undefined) throw new Error('missing allowance token');
  return found.decimals;
}

/** A typed amount in base units. Empty is zero. Anything else that is not a plain decimal is refused. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const trimmed = text.trim();
  if (trimmed === '') return 0n;
  if (!WHOLE.safeParse(trimmed).success) return null;
  const [whole, frac = ''] = trimmed.split('.');
  if (whole === undefined || frac.length > decimals) return null;
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

export function parsedAmounts(
  text: AmountText,
): { sol: bigint; usdc: bigint; usdt: bigint } | null {
  const sol = parseAmount(text.sol, decimalsOf('SOL'));
  const usdc = parseAmount(text.usdc, decimalsOf('USDC'));
  const usdt = parseAmount(text.usdt, decimalsOf('USDT'));
  if (sol === null || usdc === null || usdt === null) return null;
  return { sol, usdc, usdt };
}

/** Whether every amount can be read and there is something to put in. */
export function hasAmount(parsed: ReturnType<typeof parsedAmounts>): boolean {
  return parsed !== null && parsed.sol + parsed.usdc + parsed.usdt > 0n;
}

/** Paise, shown as rupees. The price is paise per whole token. */
export function rupeeText(baseUnits: bigint, priceMinor: bigint, decimals: number): string {
  const paise = (baseUnits * priceMinor) / 10n ** BigInt(decimals);
  const whole = paise / 100n;
  const frac = (paise % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}`;
}

export function fitsFields(amounts: readonly bigint[], most: readonly bigint[]): boolean {
  if (amounts.length !== most.length) return false;
  return amounts.every((amount, index) => {
    const cap = most[index];
    return cap !== undefined && amount <= cap;
  });
}

/** The most of each token: its ceiling, or what can be spent, whichever is less. */
export function fieldsFor(
  sized: SizedAllowance,
  held: HeldAmounts,
  solSpendable: bigint,
): AmountField[] {
  return sized.tokens.map((token) => {
    const room = token.symbol === 'SOL' ? solSpendable : held[token.symbol];
    const mostBase = maxFund(token.ceiling, room);
    return {
      symbol: token.symbol,
      most: baseUnitsToDecimal(mostBase, token.decimals),
      mostBase,
      priceMinor: token.priceMinor,
      decimals: token.decimals,
    };
  });
}
