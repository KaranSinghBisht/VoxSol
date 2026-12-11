import type { Address } from '@solana/kit';
import type { Language } from '@voxsol/spoken-preview';
import type { Checked, CheckedTransaction, SendApproval } from '@voxsol/solana/verify';
import type { PriceSnapshot } from './amount';
import { approvalFor, sameSend, type SendChoice } from './approval';
import type { PlanResponse, ReissueResponse, SendFacts } from './contract';
import { buildSendPreview } from './preview';
import {
  FRESH_FOR_MS,
  SIGN_WITHIN_MS,
  type PreparedSend,
  type SendRefusal,
  type WaitingSend,
} from './send-state';

/** What preparing a send needs from the browser. */
export interface PrepareDeps {
  /** The Privy session's wallet in this browser, never the server's. */
  readonly wallet: Address;
  /** checkTransaction over this browser's own RPC connection (features/chain). */
  readonly check: (wire: string, approval: SendApproval) => Promise<Checked<CheckedTransaction>>;
  /**
   * The highest block height any transaction checked now can land at, by
   * this browser's own RPC: the newest blockhash's last valid height, read
   * from a node at least as far as the check's simulation, plus
   * LIFE_LAG_BLOCKS as a margin. Null when the RPC gave no usable answer.
   */
  readonly lifeBound: () => Promise<bigint | null>;
  /** The controller's clock, in milliseconds since the epoch. */
  readonly now: () => number;
}

export type Prepared =
  | { readonly ok: true; readonly send: PreparedSend }
  | { readonly ok: false; readonly refusal: SendRefusal };

interface Offer {
  readonly proposalId: string;
  readonly expiresAt: number;
  readonly transaction: string;
  /** The last valid height the server states. Compared with the bound; never used as one. */
  readonly statedLastValid: bigint;
  readonly prices: PriceSnapshot;
  readonly language: Language;
}

const refused = (refusal: SendRefusal): Prepared => ({ ok: false, refusal });

/**
 * Checks the server's transaction against the approval on this browser's
 * own RPC connection, reads the bound on its life there too, then writes
 * the preview from what that simulation observed. A server that states a
 * longer life than any blockhash this browser has seen is refused. Any
 * refusal is final for this transaction: nothing is signed.
 */
async function checkAndPreview(
  choice: SendChoice,
  approval: SendApproval,
  offer: Offer,
  deps: PrepareDeps,
): Promise<Prepared> {
  const checked = await deps.check(offer.transaction, approval);
  if (!checked.ok) return refused({ kind: 'check', reason: checked.reason });
  const lifeBound = await deps.lifeBound();
  if (lifeBound === null) return refused({ kind: 'check', reason: 'simulation_unavailable' });
  if (offer.statedLastValid > lifeBound) return refused({ kind: 'mismatch', mismatch: 'lifetime' });
  const { observed } = checked.value;
  const preview = buildSendPreview(observed, choice.contact, offer.prices, offer.language);
  if (preview === null) return refused({ kind: 'preview' });
  const now = deps.now();
  return {
    ok: true,
    send: {
      proposalId: offer.proposalId,
      choice,
      approval,
      checked: checked.value,
      preview,
      language: offer.language,
      prices: offer.prices,
      lifeBound,
      expiresAt: offer.expiresAt,
      freshUntil: now + FRESH_FOR_MS,
      signableUntil: now + SIGN_WITHIN_MS,
    },
  };
}

/** The approval from the user's choice, held against what the server says it built, then checked. */
async function prepareAgainst(
  choice: SendChoice,
  facts: SendFacts,
  offer: Offer,
  deps: PrepareDeps,
): Promise<Prepared> {
  const approved = approvalFor(choice, deps.wallet, { facts, prices: offer.prices });
  if (!approved.ok) {
    return 'valuation' in approved
      ? refused({ kind: 'valuation', reason: approved.valuation })
      : refused({ kind: 'mismatch', mismatch: approved.mismatch });
  }
  return checkAndPreview(choice, approved.approval, offer, deps);
}

/**
 * A planned send, prepared for approval: the approval is built from the
 * user's choice, the verified book, the registry and the session's wallet
 * (approval.ts), the server's facts must match it, a rupee or dollar
 * amount must pass the compiled bands, and the transaction must pass the
 * check.
 */
export function prepareFromPlan(
  choice: SendChoice,
  plan: PlanResponse,
  language: Language,
  deps: PrepareDeps,
): Promise<Prepared> {
  const prices = { usdPrices: plan.valuation.usdPrices, inrPerUsd: plan.valuation.inrPerUsd };
  const offer = {
    proposalId: plan.proposalId,
    expiresAt: Date.parse(plan.expiresAt),
    transaction: plan.transaction,
    statedLastValid: BigInt(plan.lastValidBlockHeight),
    prices,
    language,
  };
  return prepareAgainst(choice, plan.facts, offer, deps);
}

/**
 * A send left waiting before a reload, or in another tab, under review: a
 * fresh transaction for it, prepared exactly as a planned one. The choice
 * comes from the verified book and the send's own token and exact amount;
 * the prices are those its plan used, under the same bands.
 */
export function prepareFromWaiting(
  choice: SendChoice,
  waiting: WaitingSend,
  reissue: ReissueResponse,
  language: Language,
  deps: PrepareDeps,
): Promise<Prepared> {
  const offer = {
    proposalId: waiting.proposalId,
    expiresAt: waiting.expiresAt,
    transaction: reissue.transaction,
    statedLastValid: BigInt(reissue.lastValidBlockHeight),
    prices: waiting.prices,
    language,
  };
  return prepareAgainst(choice, reissue.facts, offer, deps);
}

/**
 * A fresh transaction for a send already prepared: checked again from
 * scratch against the same approval, its life bound read again, and its
 * preview written anew. The caller compares the two previews.
 */
export async function prepareFromReissue(
  previous: PreparedSend,
  reissue: ReissueResponse,
  deps: PrepareDeps,
): Promise<Prepared> {
  const mismatch = sameSend(previous.approval, reissue.facts);
  if (mismatch !== null) return refused({ kind: 'mismatch', mismatch });
  const offer = {
    proposalId: previous.proposalId,
    expiresAt: previous.expiresAt,
    transaction: reissue.transaction,
    statedLastValid: BigInt(reissue.lastValidBlockHeight),
    prices: previous.prices,
    language: previous.language,
  };
  return checkAndPreview(previous.choice, previous.approval, offer, deps);
}
