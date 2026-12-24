import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS } from '@voxsol/intents/tokens';
import type { Language } from '@voxsol/spoken-preview';
import type { SendChoice } from './approval';
import type { OpenSend } from './contract';
import { prepareFromWaiting } from './prepare-send';
import type { Flow } from './send-flow';
import { followOwnSignature, followResumed, unprovenSignature } from './send-follow';
import type { FollowTarget, WaitingSend } from './send-state';
import { drop, refresh, settle, valueOf } from './send-steps';
import type { SettledVerdict } from './signed-memory';

/**
 * Picking a send up after a reload, or in another tab (GET /api/sends), in
 * this order:
 * 1. An open send this browser signed whose signature has no "never"
 *    verdict yet: that signature is followed as its own, whatever status
 *    the server reports (a reload while the post was on its way lists it as
 *    pending). No Review, and no fresh copy, unless it is proven never to
 *    have landed.
 * 2. A submitted send: the signature the server names, followed (below).
 * 3. A pending send: offered to review if this browser planned it,
 *    otherwise to cancel only.
 */

/**
 * How a submitted send is followed on the server's word. Its signature
 * counts as this browser's own only when it is the very one remembered
 * here (by now proven never to have landed, or step 1 would have taken
 * it): then that verdict stands. Any other is followed with the claimed
 * transaction's stored height, which can bring only sent or failed in the
 * server's words, or "couldn't confirm", never "nothing left your wallet".
 */
export function resumedTarget(
  open: OpenSend,
  signature: string,
  flow: Flow,
): { readonly target: FollowTarget; readonly verdict: SettledVerdict | null } {
  const remembered = flow.deps.signed.recall(open.proposalId);
  const own = remembered !== null && remembered.signature === signature;
  const stated = open.lastValidBlockHeight === null ? 0n : BigInt(open.lastValidBlockHeight);
  const target = {
    proposalId: open.proposalId,
    lifeBound: own ? remembered.lifeBound : stated,
    expiresAt: Date.parse(open.expiresAt),
    send: null,
    ownSignature: own,
    pendingOnServer: false,
  };
  return { target, verdict: own ? remembered.verdict : null };
}

function waitingOf(open: OpenSend, flow: Flow): WaitingSend {
  return {
    proposalId: open.proposalId,
    token: open.facts.token,
    amount: BigInt(open.facts.amount),
    recipient: open.facts.recipient,
    expiresAt: Date.parse(open.expiresAt),
    prices: open.prices,
    // Planned here, and listed with exactly the token, amount and recipient planned.
    plannedHere: flow.deps.signed.plannedHere(open.proposalId, {
      token: open.facts.token,
      amount: BigInt(open.facts.amount),
      recipient: open.facts.recipient,
    }),
  };
}

/** Step 1: follows the newest open send holding a signature made here and not proven unlanded. */
function followSignedHere(flow: Flow, token: number, sends: readonly OpenSend[]): boolean {
  for (const open of sends) {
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

/**
 * Asks the server for the user's open sends, from the form only, and picks
 * one up in the order above. A list that fails leaves the form as it is:
 * the server still refuses a second send while one is on its way.
 */
export async function resumeSends(flow: Flow): Promise<void> {
  if (flow.state().phase !== 'idle') return;
  const token = flow.step();
  const answer = valueOf(await flow.deps.api.list());
  if (!flow.isCurrent(token) || !answer.ok) return;
  const { sends } = answer.value;
  if (followSignedHere(flow, token, sends)) return;
  const submitted = sends.find((send) => send.status === 'submitted');
  const signature = submitted?.signature ?? null;
  if (submitted !== undefined && signature !== null) {
    const { target, verdict } = resumedTarget(submitted, signature, flow);
    followResumed(flow, token, target, { signature, verdict }, refresh);
    return;
  }
  const waiting = sends.find((send) => send.status !== 'submitted');
  if (waiting !== undefined) {
    flow.set(token, { phase: 'waiting', waiting: waitingOf(waiting, flow) });
  }
}

/**
 * After a new send was refused because three already wait: shows one of
 * them, to review or cancel. "Approve or cancel one first" is no help on a
 * form that offers neither, and on a bad connection the three can be plans
 * this page never heard back about. Never one signed here.
 */
export async function offerWaiting(flow: Flow): Promise<void> {
  const state = flow.state();
  const refusal = state.phase === 'refused' ? state.refusal : null;
  if (refusal?.kind !== 'server' || refusal.error.error !== 'too_many_pending') return;
  const token = flow.step();
  const answer = valueOf(await flow.deps.api.list());
  if (!flow.isCurrent(token) || !answer.ok) return;
  const waiting = answer.value.sends.find(
    ({ status, proposalId }) =>
      status !== 'submitted' && unprovenSignature(flow, proposalId) === null,
  );
  if (waiting !== undefined) {
    flow.set(token, { phase: 'waiting', waiting: waitingOf(waiting, flow) });
  }
}

/** The choice a waiting send is reviewed as: the verified book's contact, its token and exact amount. */
export function choiceOfWaiting(waiting: WaitingSend, contact: SendChoice['contact']): SendChoice {
  const value = baseUnitsToDecimal(waiting.amount, TOKENS[waiting.token].decimals);
  return { contact, token: waiting.token, amount: { value, unit: 'token' } };
}

/**
 * Review: a fresh transaction for the waiting send, checked from scratch
 * against an approval built from `contact` (the verified book's, at the
 * send's recipient address), the send's token and its exact amount. Any
 * refusal calls the proposal off. Only for a send this browser planned; a
 * signature made here since (in another tab) is followed instead.
 */
export async function reviewWaiting(
  flow: Flow,
  contact: SendChoice['contact'],
  language: Language,
): Promise<void> {
  const state = flow.state();
  if (state.phase !== 'waiting' || !state.waiting.plannedHere) return;
  const { waiting } = state;
  const prior = unprovenSignature(flow, waiting.proposalId);
  if (prior !== null) {
    const { proposalId, expiresAt } = waiting;
    const proposal = { proposalId, expiresAt, pendingOnServer: true };
    followOwnSignature(flow, flow.step(), proposal, prior, refresh);
    return;
  }
  const choice = choiceOfWaiting(waiting, contact);
  const token = flow.step();
  flow.set(token, { phase: 'checking', choice, proposalId: waiting.proposalId });
  const answer = valueOf(await flow.deps.api.reissue(waiting.proposalId));
  if (!flow.isCurrent(token)) return;
  if (!answer.ok) {
    drop(flow, waiting.proposalId);
    flow.set(token, answer.state);
    return;
  }
  const prepared = await prepareFromWaiting(choice, waiting, answer.value, language, flow.deps);
  settle(flow, token, prepared, waiting.proposalId, null);
}
