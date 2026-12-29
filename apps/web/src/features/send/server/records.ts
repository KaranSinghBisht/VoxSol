import 'server-only';
import type { SendIntent } from '@voxsol/intents';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { Language } from '@voxsol/spoken-preview';
import type { ObservedChange } from '@voxsol/solana/observe';
import * as z from 'zod';
import { INR_PER_USD_BAND, PRICE_BANDS, usableUnderBand } from '@/features/limits/beta-cap';
import { paiseOf, rupeesText, type PriceSnapshot } from '../amount';
import { U64String } from '../contract';
import type { IssuedTransaction, StoredSend } from './deps';

/**
 * The rows a send writes, in exactly the shapes @voxsol/db takes, so the
 * route lane passes them on unchanged: the proposal (NewProposal), its
 * audit entries (NewAuditEntry's data) and its ledger entry
 * (NewLedgerEntry). Amounts are decimal strings of base units, prices and
 * values decimal strings; nothing goes through a float on the way in.
 *
 * What the audit log holds, by the db README's rule: what the user approved
 * (the recipient's address included) and fixed codes; never a transcript,
 * a token, a key or a signed transaction.
 */

export type SendIntentValue = z.output<typeof SendIntent>;

/** JSON @voxsol/db stores: numbers only as safe integers, so figures travel as strings. */
type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

/** What rebuilds a send's transaction when its blockhash expires: the proposal's `rebuild`. */
export interface SendRebuild {
  /** Micro-lamports per compute unit the first transaction set; every reissue sets the same. */
  readonly computeUnitPrice: bigint;
  /** The prices the cap and any rupee or dollar amount used, under their bands. */
  readonly prices: PriceSnapshot;
}

const DecimalPrice = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,24})(\.[0-9]{1,18})?$/)
  .refine((text) => Number(text) > 0);

const RebuildJson = z.strictObject({
  v: z.literal(1),
  computeUnitPrice: U64String,
  usdPrices: z.record(z.enum(TOKEN_SYMBOLS), DecimalPrice.nullable()),
  inrPerUsd: DecimalPrice.nullable(),
});

/** A banded price as a decimal string, or null. Banded prices are at least 0.9, so never an exponent. */
function decimalOf(value: number | null): string | null {
  return value === null ? null : String(value);
}

/** The prices to keep: each under its band, as the cap valued them, or null. */
export function bandedPrices(prices: PriceSnapshot): PriceSnapshot {
  const usdPrices = Object.fromEntries(
    TOKEN_SYMBOLS.map((symbol) => [
      symbol,
      usableUnderBand(prices.usdPrices[symbol], PRICE_BANDS[symbol]),
    ]),
  ) as Record<TokenSymbol, number | null>;
  return { usdPrices, inrPerUsd: usableUnderBand(prices.inrPerUsd, INR_PER_USD_BAND) };
}

export function rebuildJson(rebuild: SendRebuild): { readonly [key: string]: Json } {
  const usdPrices = Object.fromEntries(
    TOKEN_SYMBOLS.map((symbol) => [symbol, decimalOf(rebuild.prices.usdPrices[symbol])]),
  );
  return {
    v: 1,
    computeUnitPrice: rebuild.computeUnitPrice.toString(),
    usdPrices,
    inrPerUsd: decimalOf(rebuild.prices.inrPerUsd),
  };
}

/** A stored `rebuild`, or null when it isn't one this version wrote. */
export function readRebuild(json: unknown): SendRebuild | null {
  const parsed = RebuildJson.safeParse(json);
  if (!parsed.success) return null;
  const { usdPrices, inrPerUsd, computeUnitPrice } = parsed.data;
  const prices = Object.fromEntries(
    TOKEN_SYMBOLS.map((symbol) => {
      const price = usdPrices[symbol];
      return [symbol, price === null ? null : Number(price)];
    }),
  ) as Record<TokenSymbol, number | null>;
  return {
    computeUnitPrice: BigInt(computeUnitPrice),
    prices: { usdPrices: prices, inrPerUsd: inrPerUsd === null ? null : Number(inrPerUsd) },
  };
}

/** @voxsol/db's NewProposal for a send. */
export interface NewSendProposal {
  readonly source: 'app' | 'mcp';
  readonly intent: SendIntentValue;
  readonly language: Language;
  readonly previewText: string;
  readonly previewSpeech: string;
  readonly bounds: {
    readonly kind: 'send';
    readonly inputMint: string;
    readonly inputAmount: string;
    readonly contactId: string;
    readonly maxFeeLamports: string;
  };
  readonly unsignedTransaction: string;
  readonly rebuild: { readonly [key: string]: Json };
}

/** The intent entry's data. */
export interface IntentAudit {
  readonly source: 'app' | 'mcp';
  readonly intent: SendIntentValue;
}

/**
 * The simulation entry's data: each mint's change for the user (negative
 * when it falls), the fee, and the issued transaction it simulated.
 */
export interface SimulationAudit {
  readonly changes: readonly { readonly mint: string; readonly delta: string }[];
  readonly feeLamports: string;
  /** SHA-256 of the issued transaction's message bytes, as issued_transactions keeps it. */
  readonly messageHash: string;
}

/** What the server observed of the transaction it issued, as the simulation entry records it. */
export function simulationAudit(observed: ObservedChange, messageHash: string): SimulationAudit {
  const { fee } = observed;
  return {
    changes: observed.movements.map((movement) => ({
      mint: movement.mint,
      delta: (movement.arrives - movement.leaves).toString(),
    })),
    feeLamports: (fee.paidByUser ? fee.base + fee.priority : 0n).toString(),
    messageHash,
  };
}

/** The approval entry's data: the bounds exactly as approved, with the passkey. */
export interface ApprovalAudit {
  readonly method: 'passkey';
  readonly inputMint: string;
  readonly inputAmount: string;
  readonly outputMint: null;
  readonly minOutputAmount: null;
  readonly recipientAddress: string;
  readonly maxFeeLamports: string;
}

export function approvalAudit(proposal: StoredSend): ApprovalAudit {
  return {
    method: 'passkey',
    inputMint: TOKENS[proposal.token].mint,
    inputAmount: proposal.amount.toString(),
    outputMint: null,
    minOutputAmount: null,
    recipientAddress: proposal.recipient,
    maxFeeLamports: proposal.maxFeeLamports.toString(),
  };
}

interface LedgerMovement {
  readonly direction: 'out';
  readonly mint: string;
  readonly amount: string;
  readonly usdPrice: string | null;
  readonly fiatValue: string | null;
}

/** @voxsol/db's NewLedgerEntry for a send just claimed. */
export interface NewSendLedgerEntry {
  readonly signature: string;
  readonly kind: 'send';
  readonly proposalId: string;
  readonly status: 'submitted';
  readonly finalizedSlot: null;
  readonly feeLamports: string;
  readonly valuation: { readonly currency: 'INR'; readonly usdRate: string } | null;
  readonly movements: readonly LedgerMovement[];
}

function movement(token: TokenSymbol, amount: bigint, prices: PriceSnapshot): LedgerMovement {
  const paise = paiseOf(token, amount, prices);
  return {
    direction: 'out',
    mint: TOKENS[token].mint,
    amount: amount.toString(),
    usdPrice: decimalOf(prices.usdPrices[token]),
    fiatValue: paise === null ? null : rupeesText(paise),
  };
}

/** The ledger entry: the tokens sent and any deposit, valued in rupees with the plan's prices. */
export function ledgerEntry(
  proposal: StoredSend,
  signature: string,
  issued: IssuedTransaction,
): NewSendLedgerEntry {
  const { prices } = proposal.rebuild;
  const movements = [movement(proposal.token, proposal.amount, prices)];
  if (issued.accountDeposit > 0n) movements.push(movement('SOL', issued.accountDeposit, prices));
  const rate = decimalOf(prices.inrPerUsd);
  return {
    signature,
    kind: 'send',
    proposalId: proposal.id,
    status: 'submitted',
    finalizedSlot: null,
    feeLamports: issued.networkFee.toString(),
    valuation: rate === null ? null : { currency: 'INR', usdRate: rate },
    movements: rate === null ? movements.map((each) => ({ ...each, fiatValue: null })) : movements,
  };
}
