import type { Address } from '@solana/kit';
import type { Language } from '@voxsol/spoken-preview';
import type { Checked, CheckedTransaction, SwapApproval } from '@voxsol/solana/verify';
import type { ChainResult } from '@/features/chain/json-rpc';
import {
  PYTH_SOL_USD_ACCOUNT,
  readSolUsd,
  type OracleAccount,
  type SolUsdRange,
} from '@/features/chain/sol-usd-oracle';
import type { PriceSnapshot } from '@/features/send/amount';
import { swapApprovalFor, type SwapChoice } from './approval';
import type { SwapFacts } from './contract';
import { buildSwapPreview } from './swap-preview';
import { FRESH_FOR_MS, SIGNING_MARGIN_MS, type PreparedSwap, type SwapRefusal } from './swap-state';

/** What preparing a swap needs from the browser: all of it its own, never the server's. */
export interface PrepareSwapDeps {
  /** The Privy session's wallet. */
  readonly wallet: Address;
  /** checkTransaction over this browser's own RPC connection. */
  readonly check: (wire: string, approval: SwapApproval) => Promise<Checked<CheckedTransaction>>;
  /** The newest blockhash's last valid height plus a margin, on this browser's RPC (send's life-bound.ts). */
  readonly lifeBound: () => Promise<bigint | null>;
  /** One account on this browser's RPC: the oracle's. */
  readonly readAccount: (address: string) => Promise<ChainResult<OracleAccount | null>>;
  readonly now: () => number;
}

export type PreparedOutcome =
  | { readonly ok: true; readonly swap: PreparedSwap }
  | { readonly ok: false; readonly refusal: SwapRefusal };

/** A quote as the server offered it: the transaction and what it says it is. */
export interface Offer {
  readonly proposalId: string;
  readonly expiresAt: number;
  readonly transaction: string;
  readonly facts: SwapFacts;
  readonly prices: PriceSnapshot;
  readonly language: Language;
}

const refused = (refusal: SwapRefusal): PreparedOutcome => ({ ok: false, refusal });

/** SOL's range from the oracle when SOL is on either side; null when it isn't needed. */
async function oracleFor(
  choice: SwapChoice,
  deps: PrepareSwapDeps,
): Promise<{ ok: true; range: SolUsdRange | null } | { ok: false; refusal: SwapRefusal }> {
  if (choice.from !== 'SOL' && choice.to !== 'SOL') return { ok: true, range: null };
  const read = await deps.readAccount(PYTH_SOL_USD_ACCOUNT);
  const reading = readSolUsd(read.ok ? read.value : null);
  return reading.ok
    ? { ok: true, range: reading.range }
    : { ok: false, refusal: { kind: 'oracle', reason: reading.reason } };
}

/** When the quote must be replaced: 40 seconds on, or 15 before an RFQ quote runs out. */
function freshUntil(facts: SwapFacts, now: number): number {
  const fresh = now + FRESH_FOR_MS;
  if (facts.quoteExpiresAt === null) return fresh;
  return Math.min(fresh, Date.parse(facts.quoteExpiresAt) - SIGNING_MARGIN_MS);
}

/**
 * Prepares a quote for approval, all in this browser: the approval from
 * the user's choice with the quote's minimum held to the oracle's rate and
 * its fee to the app's bound (approval.ts); the check on its own RPC
 * (allowlist, signers, Jupiter's on-chain floor at its most pessimistic,
 * the simulation); the fee payer read from the transaction and compared
 * with what the server said; the life bound on its own RPC; the preview
 * from its own simulation. Any refusal is final for this quote.
 */
export async function prepareSwap(
  choice: SwapChoice,
  offer: Offer,
  deps: PrepareSwapDeps,
): Promise<PreparedOutcome> {
  const oracle = await oracleFor(choice, deps);
  if (!oracle.ok) return refused(oracle.refusal);
  const approved = swapApprovalFor(choice, deps.wallet, offer, oracle.range);
  if (!approved.ok) return refused({ kind: 'approval', refusal: approved.refusal });
  const { approval } = approved;
  const checked = await deps.check(offer.transaction, approval);
  if (!checked.ok) return refused({ kind: 'check', reason: checked.reason });
  const walletPays = checked.value.transaction.feePayer === deps.wallet;
  if (walletPays !== (offer.facts.payer === 'wallet')) {
    return refused({ kind: 'approval', refusal: { kind: 'mismatch', mismatch: 'payer' } });
  }
  const lifeBound = await deps.lifeBound();
  if (lifeBound === null) return refused({ kind: 'check', reason: 'simulation_unavailable' });
  const facts = {
    to: choice.to,
    minimum: approval.output.minAmount,
    routingFee: offer.facts.routingFee,
  };
  const preview = buildSwapPreview(checked.value.observed, facts, offer.prices, offer.language);
  if (preview === null) return refused({ kind: 'preview' });
  const now = deps.now();
  const until = freshUntil(offer.facts, now);
  if (until <= now) return refused({ kind: 'server', error: { error: 'blockhash_expired' } });
  return {
    ok: true,
    swap: {
      proposalId: offer.proposalId,
      choice,
      approval,
      checked: checked.value,
      facts: offer.facts,
      walletPays,
      preview,
      language: offer.language,
      prices: offer.prices,
      lifeBound,
      expiresAt: offer.expiresAt,
      freshUntil: until,
    },
  };
}
