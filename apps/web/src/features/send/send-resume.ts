import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS } from '@voxsol/intents/tokens';
import type { Language } from '@voxsol/spoken-preview';
import type { SendChoice } from './approval';
import type { OpenSend } from './contract';
import { prepareFromWaiting } from './prepare-send';
import type { Flow } from './send-flow';
import { followResumed } from './send-follow';
import type { FollowTarget, WaitingSend } from './send-state';
import { drop, refresh, settle, valueOf } from './send-steps';
import type { SettledVerdict } from './signed-memory';

/**
 * Picking a send up after a reload, or in another tab (GET /api/sends): a
 * submitted one is followed again on this browser's own RPC; a pending one
 * is offered to review or cancel, and reviewing checks it again from
 * scratch, exactly as a new one.
 */

/**
 * How a submitted send is followed again. Only a signature this browser
 * remembers making counts as its own: then its own life bound stands, and
 * so does a verdict it already reached. Otherwise the bound is the claimed
 * transaction's height as the server stores it, which can only bring
 * "couldn't confirm" sooner or later, never "nothing left your wallet".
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
  };
  return { target, verdict: own ? remembered.verdict : null };
}

function waitingOf(open: OpenSend): WaitingSend {
  return {
    proposalId: open.proposalId,
    token: open.facts.token,
    amount: BigInt(open.facts.amount),
    recipient: open.facts.recipient,
    expiresAt: Date.parse(open.expiresAt),
    prices: open.prices,
  };
}

/**
 * Asks the server for the user's open sends, from the form only. The
 * newest submitted one is followed; otherwise the newest pending one waits
 * for the user. A list that fails leaves the form as it is: the server
 * still refuses a second send while one is on its way.
 */
export async function resumeSends(flow: Flow): Promise<void> {
  if (flow.state().phase !== 'idle') return;
  const token = flow.step();
  const answer = valueOf(await flow.deps.api.list());
  if (!flow.isCurrent(token) || !answer.ok) return;
  const { sends } = answer.value;
  const submitted = sends.find((send) => send.status === 'submitted');
  const signature = submitted?.signature ?? null;
  if (submitted !== undefined && signature !== null) {
    const { target, verdict } = resumedTarget(submitted, signature, flow);
    followResumed(flow, token, target, { signature, verdict }, refresh);
    return;
  }
  const waiting = sends.find((send) => send.status !== 'submitted');
  if (waiting !== undefined) flow.set(token, { phase: 'waiting', waiting: waitingOf(waiting) });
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
 * refusal calls the proposal off.
 */
export async function reviewWaiting(
  flow: Flow,
  contact: SendChoice['contact'],
  language: Language,
): Promise<void> {
  const state = flow.state();
  if (state.phase !== 'waiting') return;
  const { waiting } = state;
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
