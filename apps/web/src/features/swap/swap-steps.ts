import { TOKENS } from '@voxsol/intents/tokens';
import type { Language } from '@voxsol/spoken-preview';
import type { CheckedTransaction } from '@voxsol/solana/verify';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { LatestCopy, Signed } from '@/features/signing/sign-steps';
import { worseThan, type SwapChoice, type SwapCost } from './approval';
import { prepareSwap, type Offer, type PreparedOutcome } from './prepare-swap';
import type { SwapAnswer } from './swap-api';
import type { Refresh, SwapFlow } from './swap-flow';
import { followOwnSignature, holdStale, submitSigned, unprovenSignature } from './swap-follow';
import { CHANGED_HOLD_MS, IDLE, type PreparedSwap, type SwapState } from './swap-state';

/** useSigner's signCheckedTransaction: what is signed is what `latest` hands over after the passkey. */
export type SignChecked = (
  checked: CheckedTransaction,
  latest: LatestCopy,
) => Promise<Signed<string>>;

type Answer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly state: SwapState };

/** A route's answer, or the state to show instead: every failure before signing signs nothing. */
export function valueOf<T>(outcome: ApiOutcome<SwapAnswer<T>>): Answer<T> {
  if (outcome.kind === 'signed-out') {
    return { ok: false, state: { phase: 'refused', refusal: { kind: 'signed_out' } } };
  }
  if (outcome.kind === 'unavailable') {
    const refusal = { kind: 'unreachable', rateLimited: outcome.rateLimited } as const;
    return { ok: false, state: { phase: 'refused', refusal } };
  }
  const answer = outcome.value;
  if (answer.kind === 'ok') return { ok: true, value: answer.value };
  if (answer.kind === 'not_available') return { ok: false, state: { phase: 'not_available' } };
  return {
    ok: false,
    state: { phase: 'refused', refusal: { kind: 'server', error: answer.error } },
  };
}

/** Calls off a proposal on the server, best effort. */
export function drop(flow: SwapFlow, proposalId: string): void {
  flow.track('cancel', () => flow.deps.api.cancel(proposalId));
}

/** The sheet, until the quote is old enough to replace; Approve held a moment after a worse quote. */
function offer(flow: SwapFlow, token: number, swap: PreparedSwap, changed: boolean, hold: boolean) {
  flow.set(token, { phase: 'ready', swap, changed, held: hold, problem: null });
  if (hold) {
    flow.later(token, CHANGED_HOLD_MS, () => {
      flow.set(token, { phase: 'ready', swap, changed, held: false, problem: null });
    });
  }
  flow.later(token, Math.max(0, swap.freshUntil - flow.deps.now()), () => {
    flow.track('refresh', () => refreshSwap(flow, swap, changed));
  });
}

/** What the sheet said a quote costs: from the simulation the preview was written from. */
function costOf({ walletPays, preview: { diff } }: PreparedSwap): SwapCost {
  const sol = diff.movements.find(
    (each) => each.direction === 'out' && each.mint === TOKENS.SOL.mint,
  );
  return {
    walletPays,
    solOut: diff.networkFee.lamports + (sol?.baseUnits ?? 0n),
    deposit: diff.accountDeposit?.lamports ?? 0n,
  };
}

/** Whether a fresh quote is worse than the one on the sheet (approval.ts, worseThan). */
function worse(next: PreparedSwap, shown: PreparedSwap): boolean {
  return worseThan(next.approval, shown.approval, { next: costOf(next), shown: costOf(shown) });
}

/**
 * A prepared quote goes to the sheet; a refusal stops and calls off the
 * proposal. A fresh quote worse than the one shown (approval.ts,
 * worseThan) marks the sheet changed and holds Approve: a new tap.
 */
export function settle(
  flow: SwapFlow,
  token: number,
  prepared: PreparedOutcome,
  proposalId: string,
  shown: { readonly swap: PreparedSwap; readonly changed: boolean } | null,
): void {
  if (!flow.isCurrent(token) || !prepared.ok) drop(flow, proposalId);
  if (!prepared.ok) {
    flow.set(token, { phase: 'refused', refusal: prepared.refusal });
    return;
  }
  const { swap } = prepared;
  const changed = shown !== null && worse(swap, shown.swap);
  if (!flow.isCurrent(token)) return;
  offer(flow, token, swap, changed || (shown?.changed ?? false), changed);
}

function offerOf(
  plan: { proposalId: string; expiresAt: string; transaction: string; facts: Offer['facts'] },
  prices: Offer['prices'],
  language: Language,
): Offer {
  return {
    proposalId: plan.proposalId,
    expiresAt: Date.parse(plan.expiresAt),
    transaction: plan.transaction,
    facts: plan.facts,
    prices,
    language,
  };
}

/** Plans the swap on the server, then checks it here and offers it for approval. */
export async function startSwap(
  flow: SwapFlow,
  choice: SwapChoice,
  language: Language,
  requestId?: string,
): Promise<void> {
  const token = flow.step();
  flow.set(token, { phase: 'planning', choice });
  const request = {
    intent: { type: 'swap' as const, from: choice.from, to: choice.to, amount: choice.amount },
    wallet: flow.deps.wallet,
    language,
    ...(requestId === undefined ? {} : { requestId }),
  };
  const answer = valueOf(await flow.deps.api.plan(request));
  if (!flow.isCurrent(token)) {
    if (answer.ok) drop(flow, answer.value.proposalId);
    return;
  }
  if (!answer.ok) {
    flow.set(token, answer.state);
    return;
  }
  const plan = answer.value;
  flow.set(token, { phase: 'checking', choice, proposalId: plan.proposalId });
  const prices = { usdPrices: plan.valuation.usdPrices, inrPerUsd: plan.valuation.inrPerUsd };
  const prepared = await prepareSwap(choice, offerOf(plan, prices, language), flow.deps);
  if (prepared.ok && flow.isCurrent(token)) {
    const { input, output } = prepared.swap.approval;
    flow.deps.memory.markPlanned(plan.proposalId, {
      from: input.token,
      to: output.token,
      amount: input.maxAmount,
    });
  }
  settle(flow, token, prepared, plan.proposalId, null);
}

/** A fresh quote for the same proposal, checked from scratch (the re-quote rule). */
export async function refreshSwap(
  flow: SwapFlow,
  swap: PreparedSwap,
  changed = false,
): Promise<void> {
  const token = flow.step();
  if (flow.deps.now() >= swap.expiresAt) {
    flow.set(token, { phase: 'refused', refusal: { kind: 'server', error: { error: 'expired' } } });
    return;
  }
  flow.set(token, { phase: 'refreshing', swap, changed });
  const prepared = await freshQuote(flow, token, swap);
  if (prepared !== null) settle(flow, token, prepared, swap.proposalId, { swap, changed });
}

/**
 * A fresh quote for the same proposal, prepared as any other; null when
 * this step is over, or the server refused and the screen says so.
 */
async function freshQuote(
  flow: SwapFlow,
  token: number,
  swap: PreparedSwap,
  atLeast = 0n,
): Promise<PreparedOutcome | null> {
  const answer = valueOf(await flow.deps.api.requote(swap.proposalId));
  if (!flow.isCurrent(token)) return null;
  if (!answer.ok) {
    drop(flow, swap.proposalId);
    flow.set(token, answer.state);
    return null;
  }
  const offered = {
    ...answer.value,
    proposalId: swap.proposalId,
    expiresAt: new Date(swap.expiresAt).toISOString(),
  };
  const offer = offerOf(offered, swap.prices, swap.language);
  return prepareSwap(swap.choice, offer, flow.deps, atLeast);
}

export const refresh: Refresh = (flow, swap) => {
  flow.track('refresh', () => refreshSwap(flow, swap));
};

const TRY_AGAIN: ReadonlySet<SigningFailure> = new Set([
  'cancelled',
  'mfa_failed',
  'timed_out',
  'wallet_unavailable',
]);

function afterSigning(
  flow: SwapFlow,
  token: number,
  swap: PreparedSwap,
  signed: Signed<string>,
): void {
  if (!flow.isCurrent(token)) return;
  // latestQuote has already put on screen why nothing was signed.
  if (!signed.ok && signed.failure === 'withheld') return;
  if (signed.ok) {
    // A signature that comes back after its quote is all but dead is dropped
    // here, unposted and unremembered (POST_WITHIN_MS).
    if (flow.deps.now() >= swap.postableUntil) holdStale(flow, token, swap, refresh);
    else submitSigned(flow, token, swap, signed.value, refresh);
    return;
  }
  if (!TRY_AGAIN.has(signed.failure)) {
    drop(flow, swap.proposalId);
    flow.set(token, { phase: 'refused', refusal: { kind: 'signing', failure: signed.failure } });
    return;
  }
  if (flow.deps.now() >= swap.freshUntil) refresh(flow, swap);
  else
    flow.set(token, { phase: 'ready', swap, changed: false, held: false, problem: signed.failure });
}

/**
 * What the passkey just given will sign: the quote the user approved while
 * it is young (signableUntil), or a fresh one, checked from scratch, that
 * is no worse than what they approved. Null to sign nothing: the sheet
 * then shows the worse quote, for a new tap, or why the swap stopped.
 */
async function latestQuote(
  flow: SwapFlow,
  token: number,
  approved: PreparedSwap,
): Promise<PreparedSwap | null> {
  if (!flow.isCurrent(token)) return null;
  if (flow.deps.now() < approved.signableUntil) return approved;
  flow.set(token, { phase: 'signing', swap: approved, renewing: true });
  const { minAmount } = approved.approval.output;
  const prepared = await freshQuote(flow, token, approved, minAmount);
  if (prepared === null || !flow.isCurrent(token)) return null;
  if (prepared.ok && !worse(prepared.swap, approved)) return prepared.swap;
  settle(flow, token, prepared, approved.proposalId, { swap: approved, changed: false });
  return null;
}

/**
 * Approve, straight from the tap. A held sheet ignores it; a quote with
 * under 15 seconds left (freshUntil) is replaced first, for a new tap; a
 * signature this browser already made for the proposal is followed, never
 * a second one. What is signed is settled once the passkey has been given
 * (latestQuote).
 */
export function approveSwap(flow: SwapFlow, sign: SignChecked): void {
  const state = flow.state();
  if (state.phase !== 'ready' || state.held) return;
  const { swap } = state;
  const prior = unprovenSignature(flow, swap.proposalId);
  if (prior !== null) {
    const proposal = {
      proposalId: swap.proposalId,
      expiresAt: swap.expiresAt,
      pendingOnServer: false,
    };
    followOwnSignature(flow, flow.step(), proposal, prior, refresh);
    return;
  }
  if (flow.deps.now() >= swap.freshUntil) {
    flow.track('refresh', () => refreshSwap(flow, swap, state.changed));
    return;
  }
  const token = flow.step();
  flow.set(token, { phase: 'signing', swap, renewing: false });
  let quote = swap;
  const latest: LatestCopy = async () => {
    const found = await latestQuote(flow, token, swap);
    if (found !== null) quote = found;
    return found?.checked ?? null;
  };
  flow.track('signing', () =>
    sign(swap.checked, latest).then((signed) => {
      afterSigning(flow, token, quote, signed);
    }),
  );
}

function cancellable(state: SwapState): string | null {
  if (state.phase === 'checking') return state.proposalId;
  if (state.phase === 'ready' || state.phase === 'refreshing') return state.swap.proposalId;
  // Only while the fresh quote is fetched: nothing has been signed yet.
  if (state.phase === 'signing') return state.renewing ? state.swap.proposalId : null;
  return state.phase === 'waiting' ? state.waiting.proposalId : null;
}

/** Cancel: before signing only; on "couldn't confirm" for a pending proposal, a fence. */
export function cancelSwap(flow: SwapFlow): void {
  const state = flow.state();
  if (state.phase === 'unconfirmed') {
    if (!state.target.pendingOnServer) return;
    drop(flow, state.target.proposalId);
    flow.set(flow.step(), { ...state, target: { ...state.target, pendingOnServer: false } });
    return;
  }
  const proposalId = cancellable(state);
  if (proposalId === null && state.phase !== 'planning') return;
  const token = flow.step();
  if (proposalId !== null) drop(flow, proposalId);
  flow.set(token, { phase: 'cancelled' });
}

const STARTABLE: ReadonlySet<SwapState['phase']> = new Set([
  'idle',
  'refused',
  'cancelled',
  'not_available',
]);
const ENDED: ReadonlySet<SwapState['phase']> = new Set(['swapped', 'failed', 'unconfirmed']);

export const canStart = (state: SwapState): boolean => STARTABLE.has(state.phase);

export function resetSwap(flow: SwapFlow): void {
  const state = flow.state();
  if (canStart(state) || ENDED.has(state.phase)) flow.set(flow.step(), IDLE);
}
