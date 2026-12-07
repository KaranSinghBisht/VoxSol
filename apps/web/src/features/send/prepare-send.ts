import type { Address } from '@solana/kit';
import type { Language } from '@voxsol/spoken-preview';
import type { Checked, CheckedTransaction, SendApproval } from '@voxsol/solana/verify';
import type { PriceSnapshot } from './amount';
import { approvalFor, sameSend, type SendChoice } from './approval';
import type { PlanResponse, ReissueResponse } from './contract';
import { buildSendPreview } from './preview';
import { FRESH_FOR_MS, type PreparedSend, type SendRefusal } from './send-state';

/** What preparing a send needs from the browser. */
export interface PrepareDeps {
  /** The Privy session's wallet in this browser, never the server's. */
  readonly wallet: Address;
  /** The page's language, for the preview. */
  readonly language: Language;
  /** checkTransaction over this browser's own RPC connection (features/chain). */
  readonly check: (wire: string, approval: SendApproval) => Promise<Checked<CheckedTransaction>>;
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
  readonly prices: PriceSnapshot;
}

/**
 * Checks the server's transaction against the approval on this browser's
 * own RPC connection, then writes the preview from what that simulation
 * observed. Any refusal is final for this transaction: nothing is signed.
 */
async function checkAndPreview(
  choice: SendChoice,
  approval: SendApproval,
  offer: Offer,
  deps: PrepareDeps,
): Promise<Prepared> {
  const checked = await deps.check(offer.transaction, approval);
  if (!checked.ok) return { ok: false, refusal: { kind: 'check', reason: checked.reason } };
  const preview = buildSendPreview(
    checked.value.observed,
    choice.contact,
    offer.prices,
    deps.language,
  );
  if (preview === null) return { ok: false, refusal: { kind: 'preview' } };
  return {
    ok: true,
    send: {
      proposalId: offer.proposalId,
      choice,
      approval,
      checked: checked.value,
      preview,
      prices: offer.prices,
      expiresAt: offer.expiresAt,
      freshUntil: deps.now() + FRESH_FOR_MS,
    },
  };
}

/**
 * A planned send, prepared for approval: the approval is built from the
 * user's choice, the verified book, the registry and the session's wallet
 * (approval.ts), the server's facts must match it, and the transaction must
 * pass the check.
 */
export async function prepareFromPlan(
  choice: SendChoice,
  plan: PlanResponse,
  deps: PrepareDeps,
): Promise<Prepared> {
  const prices = { usdPrices: plan.valuation.usdPrices, inrPerUsd: plan.valuation.inrPerUsd };
  const approved = approvalFor(choice, deps.wallet, { facts: plan.facts, prices });
  if (!approved.ok)
    return { ok: false, refusal: { kind: 'mismatch', mismatch: approved.mismatch } };
  const offer = {
    proposalId: plan.proposalId,
    expiresAt: Date.parse(plan.expiresAt),
    transaction: plan.transaction,
    prices,
  };
  return checkAndPreview(choice, approved.approval, offer, deps);
}

/**
 * A fresh transaction for a send already prepared: checked again from
 * scratch against the same approval, and its preview written anew. The
 * caller compares the two previews.
 */
export async function prepareFromReissue(
  previous: PreparedSend,
  reissue: ReissueResponse,
  deps: PrepareDeps,
): Promise<Prepared> {
  const mismatch = sameSend(previous.approval, reissue.facts);
  if (mismatch !== null) return { ok: false, refusal: { kind: 'mismatch', mismatch } };
  const offer = {
    proposalId: previous.proposalId,
    expiresAt: previous.expiresAt,
    transaction: reissue.transaction,
    prices: previous.prices,
  };
  return checkAndPreview(previous.choice, previous.approval, offer, deps);
}
