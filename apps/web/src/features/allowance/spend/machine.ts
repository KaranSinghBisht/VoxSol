import type { DeviceKeySigner } from '../device/status';
import type { GateCode } from '../gate/constants';
import type { AllowancePermit } from '../gate/permit';
import { sameSpend } from '../gate/summary';
import type { SpendResult } from '../gate/spend-types';
import { signDevice, type LatestPermit, type SignedDevice } from '@/features/signing/sign-device';
import type { Signed } from '@/features/signing/prompt-then-sign';

export type ScreenOutcome = 'pending' | 'clear' | 'listed' | 'cannot_say' | 'none';

export type SpendPhase =
  'idle' | 'sheet' | 'changed' | 'regate' | 'signing' | 'following' | 'refused';

/** The spend sheet. `pending` is the signature the tap started, and nothing else starts one. */
export interface SpendMachine {
  readonly phase: SpendPhase;
  readonly kind: 'pay' | 'trade';
  readonly permit: AllowancePermit | null;
  readonly canApprove: boolean;
  readonly screen: ScreenOutcome;
  readonly signing: boolean;
  /** It is on its way, and only Solana's word is awaited. */
  readonly sent: boolean;
  readonly pending: Promise<Signed<SignedDevice>> | null;
  readonly code: GateCode | null;
}

function blank(kind: SpendMachine['kind'], phase: SpendPhase): SpendMachine {
  return {
    phase,
    kind,
    permit: null,
    canApprove: false,
    screen: 'none',
    signing: false,
    sent: false,
    pending: null,
    code: null,
  };
}

/** A payment can be tapped only after screening says clear. A swap has no payee to screen. */
export function screenAllows(state: Pick<SpendMachine, 'kind' | 'screen'>): boolean {
  return state.kind === 'trade' || state.screen === 'clear';
}

/** The first sheet. Approve stays off until the screen, for a payment, is clear. */
export function showSheet(
  kind: SpendMachine['kind'],
  permit: AllowancePermit,
  screen: ScreenOutcome,
): SpendMachine {
  const next: SpendMachine = { ...blank(kind, 'sheet'), permit, screen };
  return { ...next, canApprove: screenAllows(next) };
}

/** A fresh gate answer. Different figures wait for the person to look again before a tap. */
export function applyFresh(state: SpendMachine, next: SpendResult): SpendMachine {
  if (!next.ok) {
    return {
      ...state,
      phase: 'refused',
      canApprove: false,
      signing: false,
      pending: null,
      code: next.code,
    };
  }
  const same = state.permit !== null && sameSpend(state.permit.summary, next.permit.summary);
  const phase = same ? 'sheet' : 'changed';
  const shown: SpendMachine = {
    ...state,
    phase,
    permit: next.permit,
    signing: false,
    pending: null,
    code: null,
    canApprove: false,
  };
  return { ...shown, canApprove: phase === 'sheet' && screenAllows(shown) };
}

/** The person has looked at the new figures. Only then can they tap. */
export function acknowledge(state: SpendMachine): SpendMachine {
  if (state.phase !== 'changed' || state.permit === null) return state;
  const next: SpendMachine = { ...state, phase: 'sheet', canApprove: false };
  return { ...next, canApprove: screenAllows(next) };
}

/**
 * Re-runs the gate after the tap. The new permit is signed only when it
 * shows the same sheet. `staleAtMs` is not part of that comparison.
 */
export function spendLatest(
  sheet: AllowancePermit,
  gate: () => Promise<SpendResult>,
  hear: (next: SpendResult) => void,
): LatestPermit {
  return async () => {
    const next = await gate();
    hear(next);
    if (!next.ok) return null;
    return sameSpend(sheet.summary, next.permit.summary) ? next.permit : null;
  };
}

/**
 * The tap. Signing starts in this turn, with nothing awaited before it.
 * A second tap while one is in flight does nothing. A stale sheet asks
 * again and does not sign.
 */
export function answerTap(
  state: SpendMachine,
  signer: DeviceKeySigner,
  latest: LatestPermit,
  now: () => number,
): SpendMachine {
  if (state.signing || state.phase === 'signing' || state.phase === 'following') return state;
  if (state.phase !== 'sheet' || state.permit === null) return state;
  if (now() > state.permit.summary.staleAtMs)
    return { ...state, phase: 'regate', canApprove: false };
  if (!state.canApprove) return state;
  const pending = signDevice(signer, state.permit, latest, now);
  return { ...state, phase: 'signing', signing: true, pending };
}

/** A reload with an unresolved pay or trade follows it. It does not offer another tap. */
export function resumeJournal(operation: string): SpendMachine | null {
  if (operation !== 'pay' && operation !== 'trade') return null;
  return blank(operation, 'following');
}
