import type { Language } from '@voxsol/spoken-preview';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { LatestCopy, Signed } from '@/features/signing/sign-steps';
import type { SendChoice } from './approval';
import type { PlanRequest } from './contract';
import { prepareFromPlan, prepareFromReissue, type Prepared } from './prepare-send';
import { samePreview, type SendPreview } from './preview';
import type { SendAnswer } from './send-api';
import type { SignChecked } from './send-controller';
import type { Flow } from './send-flow';
import { checkAgain, followOwnSignature, submitSigned, unprovenSignature } from './send-follow';
import { CHANGED_HOLD_MS, IDLE, type PreparedSend, type SendState } from './send-state';

/** What a send starts from besides the choice: the verified book's change number and the page's language. */
export interface StartContext {
  readonly bookChange: number;
  readonly language: Language;
  /** Set only while the form still says what the ask said. Absent, the plan is unchanged. */
  readonly requestId?: string;
}

type Answer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly state: SendState };

/** A route's answer, or the state to show instead: every failure before signing sends nothing. */
export function valueOf<T>(outcome: ApiOutcome<SendAnswer<T>>): Answer<T> {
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

/** Calls off a proposal on the server, best effort: it frees one of the three pending places. */
export function drop(flow: Flow, proposalId: string): void {
  flow.track('cancel', () => flow.deps.api.cancel(proposalId));
}

function planRequest(choice: SendChoice, flow: Flow, context: StartContext): PlanRequest {
  const request: PlanRequest = {
    intent: {
      type: 'send',
      contact: choice.contact.name,
      token: choice.token,
      amount: choice.amount,
    },
    wallet: flow.deps.wallet,
    bookChange: context.bookChange,
    language: context.language,
  };
  if (context.requestId === undefined) return request;
  return { ...request, requestId: context.requestId };
}

interface Offer {
  readonly send: PreparedSend;
  /** Shown since the user last approved or cancelled: the amounts are not the ones first read. */
  readonly changed: boolean;
  /** The amounts just changed: hold Approve for a moment. */
  readonly hold: boolean;
  readonly problem: SigningFailure | null;
}

/**
 * The approval sheet, until the transaction is old enough to replace. A
 * sheet whose amounts just changed holds Approve for CHANGED_HOLD_MS, so a
 * tap meant for the copy before can't approve this one.
 */
function offer(flow: Flow, token: number, { send, changed, hold, problem }: Offer): void {
  flow.set(token, { phase: 'ready', send, changed, held: hold, problem });
  if (hold) {
    flow.later(token, CHANGED_HOLD_MS, () => {
      flow.set(token, { phase: 'ready', send, changed, held: false, problem });
    });
  }
  flow.later(token, Math.max(0, send.freshUntil - flow.deps.now()), () => {
    flow.track('refresh', () => refreshSend(flow, send, changed));
  });
}

/** A checked send goes to the sheet; a refusal stops it and calls off the proposal. */
export function settle(
  flow: Flow,
  token: number,
  prepared: Prepared,
  proposalId: string,
  shown: { readonly preview: SendPreview; readonly changed: boolean } | null,
): void {
  if (!flow.isCurrent(token) || !prepared.ok) drop(flow, proposalId);
  if (!prepared.ok) {
    flow.set(token, { phase: 'refused', refusal: prepared.refusal });
    return;
  }
  const differs = shown !== null && !samePreview(shown.preview, prepared.send.preview);
  const changed = differs || (shown?.changed ?? false);
  if (!flow.isCurrent(token)) return;
  offer(flow, token, { send: prepared.send, changed, hold: differs, problem: null });
}

/** Plans the send on the server, then checks it here and offers it for approval. */
export async function startSend(
  flow: Flow,
  choice: SendChoice,
  context: StartContext,
): Promise<void> {
  const token = flow.step();
  flow.set(token, { phase: 'planning', choice });
  const answer = valueOf(await flow.deps.api.plan(planRequest(choice, flow, context)));
  if (!flow.isCurrent(token)) {
    // Cancelled while the server planned: call off what it made.
    if (answer.ok) drop(flow, answer.value.proposalId);
    return;
  }
  if (!answer.ok) {
    flow.set(token, answer.state);
    return;
  }
  const { proposalId } = answer.value;
  flow.set(token, { phase: 'checking', choice, proposalId });
  const prepared = await prepareFromPlan(choice, answer.value, context.language, flow.deps);
  if (prepared.ok && flow.isCurrent(token)) {
    // Planned here: marked only once the check passed, with the approval's own
    // facts (the user's choice and the verified book), never the server's answer.
    const { token: symbol, amount, recipient } = prepared.send.approval;
    flow.deps.signed.markPlanned(proposalId, { token: symbol, amount, recipient });
  }
  settle(flow, token, prepared, proposalId, null);
}

/**
 * A fresh transaction for the same proposal, checked again from scratch.
 * The sheet comes back marked changed when its preview would show or say
 * anything different, or when it already was, until the user approves or
 * cancels. Never after a signature, unless the chain showed it can't land
 * (send-follow.ts).
 */
export async function refreshSend(flow: Flow, send: PreparedSend, changed = false): Promise<void> {
  const token = flow.step();
  if (flow.deps.now() >= send.expiresAt) {
    flow.set(token, { phase: 'refused', refusal: { kind: 'server', error: { error: 'expired' } } });
    return;
  }
  flow.set(token, { phase: 'refreshing', send, changed });
  const answer = valueOf(await flow.deps.api.reissue(send.proposalId));
  if (!flow.isCurrent(token)) return;
  if (!answer.ok) {
    drop(flow, send.proposalId);
    flow.set(token, answer.state);
    return;
  }
  const prepared = await prepareFromReissue(send, answer.value, flow.deps);
  settle(flow, token, prepared, send.proposalId, { preview: send.preview, changed });
}

const refresh = (flow: Flow, send: PreparedSend) => {
  flow.track('refresh', () => refreshSend(flow, send));
};

/** Failures a second tap can cure: the sheet stays, with the reason. */
const TRY_AGAIN: ReadonlySet<SigningFailure> = new Set([
  'cancelled',
  'mfa_failed',
  'timed_out',
  'wallet_unavailable',
]);

function afterSigning(flow: Flow, token: number, send: PreparedSend, signed: Signed<string>): void {
  if (!flow.isCurrent(token)) return;
  // latestCopy has already put on screen why nothing was signed.
  if (!signed.ok && signed.failure === 'withheld') return;
  if (signed.ok) {
    submitSigned(flow, token, send, signed.value, refresh);
    return;
  }
  if (!TRY_AGAIN.has(signed.failure)) {
    drop(flow, send.proposalId);
    flow.set(token, { phase: 'refused', refusal: { kind: 'signing', failure: signed.failure } });
    return;
  }
  if (flow.deps.now() >= send.freshUntil) refresh(flow, send);
  else offer(flow, token, { send, changed: false, hold: false, problem: signed.failure });
}

/**
 * What the passkey just given will sign: the copy the user approved while
 * it is young (SIGN_WITHIN_MS), or a fresh one, checked from scratch
 * against the same approval, that shows and says exactly the same. Null to
 * sign nothing: the sheet then shows what changed, for a new tap, or why
 * the send stopped.
 */
async function latestCopy(
  flow: Flow,
  token: number,
  approved: PreparedSend,
): Promise<PreparedSend | null> {
  if (!flow.isCurrent(token)) return null;
  if (flow.deps.now() < approved.signableUntil) return approved;
  const { proposalId, preview } = approved;
  flow.set(token, { phase: 'signing', send: approved, renewing: true });
  const answer = valueOf(await flow.deps.api.reissue(proposalId));
  if (!flow.isCurrent(token)) return null;
  if (!answer.ok) {
    drop(flow, proposalId);
    flow.set(token, answer.state);
    return null;
  }
  const prepared = await prepareFromReissue(approved, answer.value, flow.deps);
  if (!flow.isCurrent(token)) return null;
  if (prepared.ok && samePreview(preview, prepared.send.preview)) return prepared.send;
  settle(flow, token, prepared, proposalId, { preview, changed: false });
  return null;
}

/**
 * Approve: signs the checked transaction with the passkey. It must run
 * straight from the tap: `sign` is called before anything is awaited, so
 * the passkey prompt opens inside the tap. A held sheet ignores the tap; a
 * sheet already too old is replaced first, for a new tap. Approving ends
 * the "changed" notice: the user has read this copy. What is signed is
 * settled once the passkey has been given (latestCopy).
 */
export function approveSend(flow: Flow, sign: SignChecked): void {
  const state = flow.state();
  if (state.phase !== 'ready' || state.held) return;
  const { send } = state;
  const prior = unprovenSignature(flow, send.proposalId);
  if (prior !== null) {
    // This browser already signed this proposal (in another tab, or before a
    // reload): follow that signature; never make a second one.
    const proposal = {
      proposalId: send.proposalId,
      expiresAt: send.expiresAt,
      pendingOnServer: false,
    };
    followOwnSignature(flow, flow.step(), proposal, prior, refresh);
    return;
  }
  if (flow.deps.now() >= send.freshUntil) {
    flow.track('refresh', () => refreshSend(flow, send, state.changed));
    return;
  }
  const token = flow.step();
  flow.set(token, { phase: 'signing', send, renewing: false });
  let copy = send;
  const latest: LatestCopy = async () => {
    const found = await latestCopy(flow, token, send);
    if (found !== null) copy = found;
    return found?.checked ?? null;
  };
  flow.track('signing', () =>
    sign(send.checked, latest).then((signed) => {
      afterSigning(flow, token, copy, signed);
    }),
  );
}

/**
 * Cancel on "couldn't confirm" for a proposal the server still lists as
 * pending: a fence, so an honest server never sends it. The wording stays:
 * a signature exists that may have landed, and cancelling unlocks no
 * second one (its record keeps no "never" verdict).
 */
function fenceUnconfirmed(flow: Flow, state: Extract<SendState, { phase: 'unconfirmed' }>): void {
  if (!state.target.pendingOnServer) return;
  drop(flow, state.target.proposalId);
  flow.set(flow.step(), { ...state, target: { ...state.target, pendingOnServer: false } });
}

/** The proposal a Cancel calls off in this state, or null when there is none to call off. */
function cancellable(state: SendState): string | null {
  switch (state.phase) {
    case 'checking':
      return state.proposalId;
    case 'ready':
    case 'refreshing':
      return state.send.proposalId;
    case 'signing':
      // Only while the fresh copy is fetched: nothing has been signed yet.
      return state.renewing ? state.send.proposalId : null;
    case 'waiting':
      return state.waiting.proposalId;
    default:
      return null;
  }
}

/**
 * Cancel: before signing only. While the passkey prompt is open there is
 * nothing to cancel here (the sheet hides the button): what the prompt
 * returns is either submitted, or refused for good.
 */
export function cancelSend(flow: Flow): void {
  const state = flow.state();
  if (state.phase === 'unconfirmed') {
    fenceUnconfirmed(flow, state);
    return;
  }
  const proposalId = cancellable(state);
  if (proposalId === null && state.phase !== 'planning') return;
  const token = flow.step();
  if (proposalId !== null) drop(flow, proposalId);
  flow.set(token, { phase: 'cancelled' });
}

/** The phases from which the form can start a send. */
const STARTABLE: ReadonlySet<SendState['phase']> = new Set([
  'idle',
  'refused',
  'cancelled',
  'not_available',
]);

export function canStart(state: SendState): boolean {
  return STARTABLE.has(state.phase);
}

/** The phases a send has ended in, from which the user goes back to the form. */
const ENDED: ReadonlySet<SendState['phase']> = new Set(['sent', 'failed', 'unconfirmed']);

/** Back to the form once a send has ended. */
export function resetSend(flow: Flow): void {
  const state = flow.state();
  if (canStart(state) || ENDED.has(state.phase)) flow.set(flow.step(), IDLE);
}

export { checkAgain, refresh };
