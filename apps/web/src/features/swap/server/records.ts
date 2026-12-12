import 'server-only';
import type { SwapIntent } from '@voxsol/intents';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { Language } from '@voxsol/spoken-preview';
import type { z } from 'zod';
import { paiseOf, rupeesText, type PriceSnapshot } from '@/features/send/amount';
import { readRebuild, rebuildJson } from '@/features/send/server/records';
import { promisedMinimum } from '../bounds';
import type { SwapLegs } from '../landed';
import type { IssuedSwap, StoredSwap, SwapRebuild } from './deps';

/**
 * The rows a swap writes, in exactly the shapes @voxsol/db takes (as sends'
 * records.ts): the proposal, its audit entries and its ledger entry.
 * Amounts are decimal strings of base units; nothing goes through a float.
 */

export type SwapIntentValue = z.output<typeof SwapIntent>;

type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

/** @voxsol/db's NewProposal for a swap. */
export interface NewSwapProposal {
  readonly source: 'app' | 'mcp';
  readonly intent: SwapIntentValue;
  readonly language: Language;
  readonly previewText: string;
  readonly previewSpeech: string;
  readonly bounds: {
    readonly kind: 'swap';
    readonly inputMint: string;
    readonly inputAmount: string;
    readonly outputMint: string;
    readonly minOutputAmount: string;
    readonly maxFeeLamports: string;
  };
  readonly unsignedTransaction: string;
  readonly rebuild: { readonly [key: string]: Json };
}

export interface IntentAudit {
  readonly source: 'app' | 'mcp';
  readonly intent: SwapIntentValue;
}

export interface SimulationAudit {
  readonly changes: readonly { readonly mint: string; readonly delta: string }[];
  readonly feeLamports: string;
  readonly messageHash: string;
}

/**
 * The approval entry: the minimum the user approved, with the passkey.
 * Recorded only when it sits on the fresh quote's floor, from that floor
 * less the pair's drift up to the floor itself.
 */
export interface ApprovalAudit {
  readonly method: 'passkey';
  readonly inputMint: string;
  readonly inputAmount: string;
  readonly outputMint: string;
  readonly minOutputAmount: string;
  readonly recipientAddress: null;
  readonly maxFeeLamports: string;
}

export function approvalAudit(
  proposal: StoredSwap,
  issued: IssuedSwap,
  approved: bigint,
): ApprovalAudit | null {
  const floor = issued.minOutput;
  const lower = promisedMinimum(proposal, floor);
  if (approved < lower || approved > floor) return null;
  return {
    method: 'passkey',
    inputMint: TOKENS[proposal.from].mint,
    inputAmount: proposal.amount.toString(),
    outputMint: TOKENS[proposal.to].mint,
    minOutputAmount: approved.toString(),
    recipientAddress: null,
    maxFeeLamports: proposal.maxFeeLamports.toString(),
  };
}

/** A swap's rebuild: the send's format (computeUnitPrice unused, 0) with the cap's prices. */
export function swapRebuildJson(prices: PriceSnapshot): { readonly [key: string]: Json } {
  return rebuildJson({ computeUnitPrice: 0n, prices });
}

export function readSwapRebuild(json: unknown): SwapRebuild | null {
  const read = readRebuild(json);
  return read === null ? null : { prices: read.prices };
}

interface LedgerMovement {
  readonly direction: 'in' | 'out';
  readonly mint: string;
  readonly amount: string;
  readonly usdPrice: string | null;
  readonly fiatValue: string | null;
}

/** @voxsol/db's NewLedgerEntry for a settled swap, written once. */
export interface SwapLedgerEntry {
  readonly signature: string;
  readonly kind: 'swap';
  readonly proposalId: string;
  readonly status: 'finalized' | 'failed';
  readonly finalizedSlot: string | null;
  readonly feeLamports: string;
  readonly valuation: { readonly currency: 'INR'; readonly usdRate: string } | null;
  readonly movements: readonly LedgerMovement[];
}

function movement(
  direction: 'in' | 'out',
  token: TokenSymbol,
  amount: bigint,
  prices: PriceSnapshot,
  valued: boolean,
): LedgerMovement {
  const paise = valued ? paiseOf(token, amount, prices) : null;
  const price = prices.usdPrices[token];
  return {
    direction,
    mint: TOKENS[token].mint,
    amount: amount.toString(),
    usdPrice: price === null ? null : String(price),
    fiatValue: paise === null ? null : rupeesText(paise),
  };
}

export interface LedgerFacts {
  /** The transaction's ID when it landed; the wallet's signature when it never did. */
  readonly signature: string;
  readonly status: 'finalized' | 'failed';
  readonly slot: bigint | null;
  /** What it did, read back from the landed transaction; for one that didn't swap, the approved legs. */
  readonly legs: SwapLegs;
}

/**
 * The ledger entry: both legs and the deposit as they moved (or as approved
 * for a swap that didn't), the network fee the wallet actually paid, each
 * valued in rupees at the plan's prices.
 */
export function swapLedgerEntry(proposal: StoredSwap, facts: LedgerFacts): SwapLedgerEntry {
  const { prices } = proposal.rebuild;
  const rate = prices.inrPerUsd;
  const valued = rate !== null;
  const { gave, got, deposit, feePaid } = facts.legs;
  const movements = [
    movement('out', proposal.from, gave, prices, valued),
    movement('in', proposal.to, got, prices, valued),
  ];
  if (deposit > 0n) movements.push(movement('out', 'SOL', deposit, prices, valued));
  return {
    signature: facts.signature,
    kind: 'swap',
    proposalId: proposal.id,
    status: facts.status,
    finalizedSlot: facts.slot === null ? null : facts.slot.toString(),
    feeLamports: feePaid.toString(),
    valuation: rate === null ? null : { currency: 'INR', usdRate: String(rate) },
    movements,
  };
}

/** The legs a swap that didn't swap is recorded with: the approved input and minimum. */
export function approvedLegs(proposal: StoredSwap, minOutput: bigint, feePaid: bigint): SwapLegs {
  return { gave: proposal.amount, got: minOutput, feePaid, deposit: 0n };
}
