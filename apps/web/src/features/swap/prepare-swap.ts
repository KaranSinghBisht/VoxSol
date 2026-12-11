import type { Address } from '@solana/kit';
import type { Language } from '@voxsol/spoken-preview';
import type { Checked, CheckedTransaction, SwapApproval } from '@voxsol/solana/verify';
import type { ChainResult } from '@/features/chain/json-rpc';
import { ISSUED_TRANSACTION_VERSION } from '@/features/chain/rpc-schemas';
import { readSolUsd, type OracleRead, type SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import type { PriceSnapshot } from '@/features/send/amount';
import { rateOf, swapApprovalFor, type SwapChoice } from './approval';
import type { SwapFacts } from './contract';
import { buildSwapPreview } from './swap-preview';
import {
  FRESH_FOR_MS,
  POST_WITHIN_MS,
  SIGN_WITHIN_MS,
  SIGNING_MARGIN_MS,
  type PreparedSwap,
  type SwapRefusal,
} from './swap-state';

/** What preparing a swap needs from the browser: all of it its own, never the server's. */
export interface PrepareSwapDeps {
  /** The Privy session's wallet. */
  readonly wallet: Address;
  /** checkTransaction over this browser's own RPC connection. */
  readonly check: (wire: string, approval: SwapApproval) => Promise<Checked<CheckedTransaction>>;
  /** The newest blockhash's last valid height plus a margin, on this browser's RPC (send's life-bound.ts). */
  readonly lifeBound: () => Promise<bigint | null>;
  /** The highest slot the check has simulated at on this connection, or null before any. */
  readonly simulationSlot: () => bigint | null;
  /** The SOL/USD feed and the Clock sysvar, from a node at least at `minContextSlot`. */
  readonly readOracle: (minContextSlot: bigint | null) => Promise<ChainResult<OracleRead>>;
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

/**
 * SOL's price from the oracle when SOL is on either side (null when it
 * isn't), read after the check from a node at least as far along as the
 * check's simulation.
 */
async function oracleFor(
  approval: SwapApproval,
  deps: PrepareSwapDeps,
): Promise<{ ok: true; price: SolUsdPrice | null } | { ok: false; refusal: SwapRefusal }> {
  if (approval.input.token !== 'SOL' && approval.output.token !== 'SOL') {
    return { ok: true, price: null };
  }
  const read = await deps.readOracle(deps.simulationSlot());
  const reading = readSolUsd(read.ok ? read.value : null);
  return reading.ok
    ? { ok: true, price: reading.price }
    : { ok: false, refusal: { kind: 'oracle', reason: reading.reason, ages: reading.ages } };
}

/** When the quote must be replaced: 40 seconds on, or 15 before an RFQ quote runs out. */
function freshUntil(facts: SwapFacts, now: number): number {
  const fresh = now + FRESH_FOR_MS;
  if (facts.quoteExpiresAt === null) return fresh;
  return Math.min(fresh, Date.parse(facts.quoteExpiresAt) - SIGNING_MARGIN_MS);
}

/** The check, the payer, and the rate against the oracle: what may refuse after the approval. */
async function checked(
  offer: Offer,
  approval: SwapApproval,
  deps: PrepareSwapDeps,
): Promise<
  | { ok: true; checked: CheckedTransaction; walletPays: boolean; gapBps: bigint | null }
  | { ok: false; refusal: SwapRefusal }
> {
  const result = await deps.check(offer.transaction, approval);
  if (!result.ok) return { ok: false, refusal: { kind: 'check', reason: result.reason } };
  // Both searches pass every other version as not the swap (rpc-schemas.ts):
  // only a version 0 transaction, read from the bytes checked here, is signed.
  const { version } = result.value.transaction;
  if (version === 'legacy' || BigInt(version) !== ISSUED_TRANSACTION_VERSION) {
    return { ok: false, refusal: { kind: 'check', reason: 'unsupported_version' } };
  }
  const walletPays = result.value.transaction.feePayer === deps.wallet;
  if (walletPays !== (offer.facts.payer === 'wallet')) {
    return {
      ok: false,
      refusal: { kind: 'approval', refusal: { kind: 'mismatch', mismatch: 'payer' } },
    };
  }
  const oracle = await oracleFor(approval, deps);
  if (!oracle.ok) return oracle;
  const rate = rateOf(approval, oracle.price);
  if (rate.refusal !== null)
    return { ok: false, refusal: { kind: 'approval', refusal: rate.refusal } };
  return { ok: true, checked: result.value, walletPays, gapBps: rate.gapBps };
}

/**
 * Prepares a quote for approval, all in this browser: the approval from
 * the user's choice with the fee held to the app's bound (approval.ts); the
 * check on its own RPC (allowlist, signers, Jupiter's on-chain floor at its
 * most pessimistic, the simulation); the fee payer read from the
 * transaction and compared with what the server said; the minimum held to
 * the oracle's rate, read after the check from a node at least as far
 * along; the life bound on its own RPC; the preview from its own
 * simulation. Any refusal is final for this quote. `atLeast` is the minimum
 * the user has just approved, for the quote that replaces that one.
 */
export async function prepareSwap(
  choice: SwapChoice,
  offer: Offer,
  deps: PrepareSwapDeps,
  atLeast = 0n,
): Promise<PreparedOutcome> {
  const approved = swapApprovalFor(choice, deps.wallet, offer, atLeast);
  if (!approved.ok) return refused({ kind: 'approval', refusal: approved.refusal });
  const { approval } = approved;
  const passed = await checked(offer, approval, deps);
  if (!passed.ok) return refused(passed.refusal);
  const lifeBound = await deps.lifeBound();
  if (lifeBound === null) return refused({ kind: 'check', reason: 'simulation_unavailable' });
  const facts = {
    to: choice.to,
    minimum: approval.output.minAmount,
    routingFee: offer.facts.routingFee,
  };
  const preview = buildSwapPreview(passed.checked.observed, facts, offer.prices, offer.language);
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
      checked: passed.checked,
      facts: offer.facts,
      walletPays: passed.walletPays,
      oracleGapBps: passed.gapBps,
      checkedSlot: deps.simulationSlot() ?? 0n,
      preview,
      language: offer.language,
      prices: offer.prices,
      lifeBound,
      expiresAt: offer.expiresAt,
      freshUntil: until,
      signableUntil: Math.min(until, now + SIGN_WITHIN_MS),
      postableUntil: Math.min(until, now + POST_WITHIN_MS),
    },
  };
}
