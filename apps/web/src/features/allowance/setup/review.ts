import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import type { Address } from '@solana/kit';
import type { AllowancePreset, SetupInput, SetupPlan } from '@voxsol/allowance';
import type { BookEntry } from '@/features/contacts/verify-book';
import { ALLOWANCE_TOKENS, type AllowanceToken } from '../constants';
import { floatText, networkFeeText } from './planned-figures';

const SYMBOLS = ['SOL', 'USDC', 'USDT'] as const;
type Symbol = (typeof SYMBOLS)[number];

export interface ReviewLine {
  readonly symbol: Symbol;
  readonly goesIn: string;
  readonly day: string;
  readonly all: string;
}

export interface PayLine {
  readonly name: string;
  readonly address: string;
  readonly symbol: 'USDC' | 'USDT';
  readonly amount: string;
}

export interface Review {
  readonly lines: readonly ReviewLine[];
  readonly pays: readonly PayLine[];
  readonly nobody: boolean;
  readonly fee: string;
  readonly floatSol: string;
  readonly approvals: number;
}

function tokenOf(symbol: Symbol): AllowanceToken {
  const found = ALLOWANCE_TOKENS.find((token) => token.symbol === symbol);
  if (found === undefined) throw new Error('missing allowance token');
  return found;
}

function symbolOf(mint: Address): Symbol | null {
  const found = ALLOWANCE_TOKENS.find((token) => token.mint === mint);
  return found === undefined ? null : found.symbol;
}

function funded(input: SetupInput, symbol: Symbol): bigint {
  if (symbol === 'SOL') return input.funding.wrapLamports;
  const mint = tokenOf(symbol).mint;
  return input.funding.tokens.find((token) => token.mint === mint)?.amount ?? 0n;
}

function payWindow(preset: AllowancePreset, mint: Address): bigint {
  if (preset.pay === null) return 0n;
  return preset.pay.recipients.reduce((sum, recipient) => {
    return recipient.mint === mint ? sum + recipient.perWindow : sum;
  }, 0n);
}

function payTotal(preset: AllowancePreset, mint: Address): bigint {
  return preset.pay?.totals?.find((total) => total.mint === mint)?.total ?? 0n;
}

function lineOf(input: SetupInput, preset: AllowancePreset, symbol: Symbol): ReviewLine {
  const token = tokenOf(symbol);
  const trade = preset.trade.caps.find((cap) => cap.mint === token.mint);
  const day = (trade?.perWindow ?? 0n) + payWindow(preset, token.mint);
  const all = (trade?.total ?? 0n) + payTotal(preset, token.mint);
  return {
    symbol,
    goesIn: baseUnitsToDecimal(funded(input, symbol), token.decimals),
    day: baseUnitsToDecimal(day, token.decimals),
    all: baseUnitsToDecimal(all, token.decimals),
  };
}

function payLines(preset: AllowancePreset, contacts: readonly BookEntry[]): PayLine[] {
  if (preset.pay === null) return [];
  const lines: PayLine[] = [];
  for (const recipient of preset.pay.recipients) {
    const symbol = symbolOf(recipient.mint);
    if (symbol !== 'USDC' && symbol !== 'USDT') continue;
    const contact = contacts.find((item) => item.address === recipient.owner);
    lines.push({
      name: contact?.name ?? '',
      address: recipient.owner,
      symbol,
      amount: baseUnitsToDecimal(recipient.perWindow, tokenOf(symbol).decimals),
    });
  }
  return lines;
}

/** Step 4, from the plan the person is about to approve. Amounts are the plan's, not a later simulation. */
export function reviewOf(
  input: SetupInput,
  plan: SetupPlan,
  contacts: readonly BookEntry[],
): Review {
  return {
    lines: SYMBOLS.map((symbol) => lineOf(input, plan.preset, symbol)),
    pays: payLines(plan.preset, contacts),
    nobody: plan.preset.pay === null,
    fee: networkFeeText(plan.transactions.length),
    floatSol: floatText(),
    approvals: plan.transactions.length,
  };
}
