import type { Address } from '@solana/kit';
import { tokenForMint } from '@voxsol/intents/tokens';
import {
  describeBalanceDiff,
  type BalanceDiff,
  type Counterparty,
  type Language,
  type TokenMovement,
} from '@voxsol/spoken-preview';
import { ALLOWANCE_TOKENS } from '../constants';
import type { PermitSummary } from '../gate/summary';
import { amountText } from './amount-text';

export interface SpendPreview {
  readonly text: string;
  readonly speech: string;
  readonly diff: BalanceDiff;
}

/**
 * The simulation sentence. Values stay null: one price is not a quote,
 * and a missing price is not invented as zero.
 */
export function spendPreview(
  summary: PermitSummary,
  counterparty: Counterparty,
  lang: Language,
): SpendPreview {
  const diff = diffOf(summary, counterparty);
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

function diffOf(summary: PermitSummary, counterparty: Counterparty): BalanceDiff {
  const movements: TokenMovement[] = [];
  for (const row of summary.observed.movements) {
    pushMovement(movements, row.mint, row.leaves, 'out', counterparty);
    pushMovement(movements, row.mint, row.arrives, 'in', counterparty);
  }
  return { movements, networkFee: { lamports: summary.feeLamports, value: null } };
}

function pushMovement(
  movements: TokenMovement[],
  mint: Address,
  baseUnits: bigint,
  direction: 'out' | 'in',
  counterparty: Counterparty,
): void {
  if (baseUnits <= 0n || tokenForMint(mint) === null) return;
  if (direction === 'out') {
    movements.push({ direction, mint, baseUnits, value: null, counterparty });
    return;
  }
  movements.push({ direction, mint, baseUnits, value: null });
}
