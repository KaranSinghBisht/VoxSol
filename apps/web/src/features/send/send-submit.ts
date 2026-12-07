import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { SendStatusResponse } from './contract';
import type { Flow } from './send-flow';
import type { SendAnswer } from './send-api';
import {
  MAX_POLLS,
  MAX_RESUBMITS,
  POLL_INTERVAL_MS,
  type PendingSubmit,
  type PreparedSend,
} from './send-state';

/** Asks for a fresh transaction: the signed one is too old to land (send-steps.ts). */
export type Refresh = (flow: Flow, send: PreparedSend) => void;

interface Submitting {
  readonly flow: Flow;
  readonly token: number;
  readonly send: PreparedSend;
  readonly refresh: Refresh;
}

/** Shows "still confirming", and asks again after a moment until MAX_POLLS. */
function confirm(
  at: Submitting,
  signature: string | null,
  pending: PendingSubmit,
  polls: number,
): void {
  const { flow, token, send } = at;
  const slow = polls >= MAX_POLLS;
  flow.set(token, { phase: 'confirming', send, signature, slow, pending });
  if (slow) return;
  flow.later(token, POLL_INTERVAL_MS, () => {
    void poll(at, signature, pending, polls + 1);
  });
}

async function poll(
  at: Submitting,
  signature: string | null,
  pending: PendingSubmit,
  polls: number,
): Promise<void> {
  const outcome = await at.flow.deps.api.status(at.send.proposalId);
  if (!at.flow.isCurrent(at.token)) return;
  if (outcome.kind === 'ok' && outcome.value.kind === 'ok') {
    afterStatus(at, outcome.value.value, pending, polls);
    return;
  }
  // No answer this time (or a refused session): the send may be in flight, so keep saying so.
  confirm(at, signature, pending, polls);
}

/** Where the server says the send stands, on screen. */
function afterStatus(
  at: Submitting,
  status: SendStatusResponse,
  pending: PendingSubmit,
  polls: number,
): void {
  const { flow, token, send } = at;
  switch (status.status) {
    case 'finalized':
      flow.set(token, { phase: 'sent', send, signature: status.signature });
      flow.deps.onFinalized();
      return;
    case 'failed':
      flow.set(token, { phase: 'failed', send, failure: status.failure ?? 'other' });
      return;
    case 'submitted':
      confirm(at, status.signature, pending, polls);
      return;
    case 'pending':
    case 'approved':
      // The server never claimed it: the signed transaction didn't arrive. Post it again.
      if (pending.resubmits < MAX_RESUBMITS)
        void post(at, pending.signedWire, pending.resubmits + 1);
      else
        flow.set(token, { phase: 'refused', refusal: { kind: 'unreachable', rateLimited: false } });
      return;
    case 'expired':
      flow.set(token, {
        phase: 'refused',
        refusal: { kind: 'server', error: { error: 'expired' } },
      });
      return;
    case 'cancelled':
      flow.set(token, { phase: 'cancelled' });
  }
}

/** What a submit's answer means, when it isn't a status. */
function afterRefusal(
  at: Submitting,
  outcome: ApiOutcome<SendAnswer<SendStatusResponse>>,
  pending: PendingSubmit,
): void {
  const { flow, token, send } = at;
  if (outcome.kind === 'signed-out') {
    flow.set(token, { phase: 'refused', refusal: { kind: 'signed_out' } });
    return;
  }
  if (outcome.kind === 'ok' && outcome.value.kind === 'refused') {
    const { error } = outcome.value;
    if (error.error === 'blockhash_expired') at.refresh(flow, send);
    else flow.set(token, { phase: 'refused', refusal: { kind: 'server', error } });
    return;
  }
  // No answer: whether the server got it is unknown. Ask where it stands; post again only if it never arrived.
  confirm(at, null, pending, 0);
}

async function post(at: Submitting, signedWire: string, resubmits: number): Promise<void> {
  at.flow.set(at.token, { phase: 'submitting', send: at.send });
  const outcome = await at.flow.deps.api.submit(at.send.proposalId, signedWire);
  if (!at.flow.isCurrent(at.token)) return;
  const pending = { signedWire, resubmits };
  if (outcome.kind === 'ok' && outcome.value.kind === 'ok') {
    afterStatus(at, outcome.value.value, pending, 0);
    return;
  }
  afterRefusal(at, outcome, pending);
}

/** Posts the signed transaction and follows it until the chain decides. */
export function submitSigned(
  flow: Flow,
  token: number,
  send: PreparedSend,
  signedWire: string,
  refresh: Refresh,
): void {
  void post({ flow, token, send, refresh }, signedWire, 0);
}

/** "Check again" after polling stopped: asks at once, then as before. */
export function checkAgain(flow: Flow, refresh: Refresh): void {
  const state = flow.state();
  if (state.phase !== 'confirming' || !state.slow) return;
  const token = flow.step();
  const at = { flow, token, send: state.send, refresh };
  void poll(at, state.signature, state.pending, 0);
}
