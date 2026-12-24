import type { Address } from '@solana/kit';
import { tokenForMint, TOKENS } from '@voxsol/intents/tokens';
import {
  describeBalanceDiff,
  type BalanceDiff,
  type Counterparty,
  type Language,
  type TokenMovement,
} from '@voxsol/spoken-preview';
import { ALLOWANCE_TOKENS } from '../constants';
import type { PermitSummary } from '../gate/summary';
import { rupeeWorth, type PriceBook } from '../prices';
import { amountText } from './amount-text';

export interface SpendPreview {
  readonly text: string;
  readonly speech: string;
  readonly diff: BalanceDiff;
}

/**
 * The simulation sentence, each amount with what it is worth "about" at the
 * portfolio's prices. Nothing is decided by these: the limits are in tokens.
 * An amount without a price says so.
 */
export function spendPreview(
  summary: PermitSummary,
  counterparty: Counterparty,
  lang: Language,
  prices: PriceBook | null,
): SpendPreview {
  const diff = diffOf(summary, counterparty, prices);
  const text = spoken(diff, lang, 'text') ?? fallback(summary);
  const speech = spoken(diff, lang, 'speech') ?? text;
  return { text, speech, diff };
}

function spoken(diff: BalanceDiff, lang: Language, mode: 'text' | 'speech'): string | null {
  try {
    const sentence = describeBalanceDiff(diff, lang, mode);
    return sentence === '' ? null : sentence;
  } catch {
    return null;
  }
}

function fallback(summary: PermitSummary): string {
  const spend = summary.spend;
  if (spend === undefined) return '';
  const token = ALLOWANCE_TOKENS.find((item) => item.mint === spend.inputMint);
  if (token === undefined) return '';
  return amountText(spend.amount, token.decimals, token.symbol);
}

/**
 * The preview reads what arrives as "at least". So a swap's output is its
 * minimum, which the transaction holds to, and not what one simulation gave.
 */
function promised({ spend }: PermitSummary, mint: Address, arrives: bigint): bigint {
  if (spend?.kind !== 'trade' || spend.outputMint !== mint) return arrives;
  return arrives < spend.minimum ? arrives : spend.minimum;
}

function diffOf(
  summary: PermitSummary,
  counterparty: Counterparty,
  prices: PriceBook | null,
): BalanceDiff {
  const movements: TokenMovement[] = [];
  const amount = (mint: Address, baseUnits: bigint) => ({
    mint,
    baseUnits,
    value: rupeeWorth(mint, baseUnits, prices),
  });
  for (const { mint, leaves, arrives } of summary.observed.movements) {
    if (tokenForMint(mint) === null) continue;
    const sure = promised(summary, mint, arrives);
    if (leaves > 0n) movements.push({ direction: 'out', ...amount(mint, leaves), counterparty });
    if (sure > 0n) movements.push({ direction: 'in', ...amount(mint, sure) });
  }
  const lamports = summary.feeLamports;
  return {
    movements,
    networkFee: { lamports, value: rupeeWorth(TOKENS.SOL.mint, lamports, prices) },
  };
}
