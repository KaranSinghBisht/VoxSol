import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS } from '@voxsol/intents/tokens';
import type { Language } from '@voxsol/spoken-preview';
import type { SwapChoice } from './approval';
import type { OpenSwap } from './contract';
import { prepareSwap } from './prepare-swap';
import type { SwapFlow } from './swap-flow';
import { followOwnSignature, followResumed, unprovenSignature } from './swap-follow';
import type { WaitingSwap } from './swap-state';
import { drop, refresh, settle, valueOf } from './swap-steps';

/**
 * Picking a swap up after a reload or in another tab (GET /api/swaps), as
 * sends do (features/send/send-resume.ts), in this order:
 * 1. An open swap this browser signed whose signature has no "never"
 *    verdict: followed as its own, with the bound and payer it kept.
 * 2. A submitted swap: the signature the server names, followed with the
 *    stored bound and as not this browser's own, so it can end only in
 *    swapped, failed, or couldn't confirm.
 * 3. A pending swap: Review (a fresh quote, checked from scratch against
 *    an approval from the swap's own pair and exact amount) only if it was
 *    planned here with exactly those; Cancel otherwise.
 */

function followSignedHere(flow: SwapFlow, token: number, swaps: readonly OpenSwap[]): boolean {
  for (const open of swaps) {
    const record = unprovenSignature(flow, open.proposalId);
    if (record === null) continue;
    const proposal = {
      proposalId: open.proposalId,
      expiresAt: Date.parse(open.expiresAt),
      pendingOnServer: open.status !== 'submitted',
    };
    followOwnSignature(flow, token, proposal, record, refresh);
    return true;
  }
  return false;
}

function followSubmitted(flow: SwapFlow, token: number, open: OpenSwap, signature: string): void {
  const remembered = flow.deps.memory.recall(open.proposalId);
  const own = remembered !== null && remembered.signature === signature;
  const target = {
    proposalId: open.proposalId,
    lifeBound: own ? remembered.lifeBound : BigInt(open.lastValidBlockHeight ?? '0'),
    expiresAt: Date.parse(open.expiresAt),
    swap: null,
    ownSignature: own,
    // Not known for a signature made elsewhere: followed as someone else's payer, never "never".
    walletPays: own ? remembered.walletPays : false,
    fromSlot: own ? remembered.fromSlot : 0n,
    pendingOnServer: false,
  };
  followResumed(
    flow,
    token,
    target,
    { signature, verdict: own ? remembered.verdict : null },
    refresh,
  );
}

function waitingOf(open: OpenSwap, flow: SwapFlow): WaitingSwap {
  const amount = BigInt(open.facts.amount);
  const { from, to } = open.facts;
  return {
    proposalId: open.proposalId,
    from,
    to,
    amount,
    expiresAt: Date.parse(open.expiresAt),
    prices: open.prices,
    plannedHere: flow.deps.memory.plannedHere(open.proposalId, { from, to, amount }),
  };
}

/** Asks for the user's open swaps, from the form only, and picks one up in the order above. */
export async function resumeSwaps(flow: SwapFlow): Promise<void> {
  if (flow.state().phase !== 'idle') return;
  const token = flow.step();
  const answer = valueOf(await flow.deps.api.list());
  if (!flow.isCurrent(token) || !answer.ok) return;
  const { swaps } = answer.value;
  if (followSignedHere(flow, token, swaps)) return;
  const submitted = swaps.find((swap) => swap.status === 'submitted');
  if (submitted?.signature) {
    followSubmitted(flow, token, submitted, submitted.signature);
    return;
  }
  const waiting = swaps.find((swap) => swap.status !== 'submitted');
  if (waiting !== undefined)
    flow.set(token, { phase: 'waiting', waiting: waitingOf(waiting, flow) });
}

/** After a new swap was refused because three actions already wait: shows one, as for sends. */
export async function offerWaiting(flow: SwapFlow): Promise<void> {
  const state = flow.state();
  const refusal = state.phase === 'refused' ? state.refusal : null;
  if (refusal?.kind !== 'server' || refusal.error.error !== 'too_many_pending') return;
  const token = flow.step();
  const answer = valueOf(await flow.deps.api.list());
  if (!flow.isCurrent(token) || !answer.ok) return;
  const waiting = answer.value.swaps.find(
    ({ status, proposalId }) =>
      status !== 'submitted' && unprovenSignature(flow, proposalId) === null,
  );
  if (waiting !== undefined)
    flow.set(token, { phase: 'waiting', waiting: waitingOf(waiting, flow) });
}

/** The choice a waiting swap is reviewed as: its own pair and exact amount. */
export function choiceOfWaiting(waiting: WaitingSwap): SwapChoice {
  const value = baseUnitsToDecimal(waiting.amount, TOKENS[waiting.from].decimals);
  return { from: waiting.from, to: waiting.to, amount: { value, unit: 'token' } };
}

/** Review: a fresh quote for the waiting swap, checked from scratch. Only for one planned here. */
export async function reviewWaiting(flow: SwapFlow, language: Language): Promise<void> {
  const state = flow.state();
  if (state.phase !== 'waiting' || !state.waiting.plannedHere) return;
  const { waiting } = state;
  const prior = unprovenSignature(flow, waiting.proposalId);
  if (prior !== null) {
    const proposal = {
      proposalId: waiting.proposalId,
      expiresAt: waiting.expiresAt,
      pendingOnServer: true,
    };
    followOwnSignature(flow, flow.step(), proposal, prior, refresh);
    return;
  }
  const choice = choiceOfWaiting(waiting);
  const token = flow.step();
  flow.set(token, { phase: 'checking', choice, proposalId: waiting.proposalId });
  const answer = valueOf(await flow.deps.api.requote(waiting.proposalId));
  if (!flow.isCurrent(token)) return;
  if (!answer.ok) {
    drop(flow, waiting.proposalId);
    flow.set(token, answer.state);
    return;
  }
  const offer = {
    ...answer.value,
    proposalId: waiting.proposalId,
    expiresAt: waiting.expiresAt,
    prices: waiting.prices,
    language,
  };
  settle(flow, token, await prepareSwap(choice, offer, flow.deps), waiting.proposalId, null);
}
