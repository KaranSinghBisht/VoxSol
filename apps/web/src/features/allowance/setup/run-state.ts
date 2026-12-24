import { isAddress, type Address } from '@solana/kit';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { LatestPermit, SignedPermit } from '@/features/signing/sign-allowance';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { AllowancePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import type { Drafted } from './arm';
import type { SetupNote } from './model';
import type { Review } from './review';

/** What the setup sheet's actions keep between one tap and the next, and what it draws. */

export interface Refs {
  draft: Drafted | null;
  permit: AllowancePermit | null;
  shown: PermitSummary | null;
  pending: Uint8Array | null;
  previous: Uint8Array | null;
  stop: AllowancePermit | null;
  home: AllowancePermit | null;
  asked: boolean;
  signing: boolean;
}

/**
 * What a way out can do now. `nothing` is no permission to stop, or no money
 * to bring home. `unread` is an allowance that could not be read, or an exit
 * that could not be checked.
 */
export type ExitReady = 'ready' | 'nothing' | 'unread';

export interface ExitsReady {
  readonly stop: ExitReady;
  readonly home: ExitReady;
}

export interface RunState {
  review: Review | null;
  note: SetupNote | null;
  summary: PermitSummary | null;
  /** Null until they have been looked for. */
  exits: ExitsReady | null;
  exitNote: boolean;
  left: 'stopped' | 'home' | null;
  /**
   * `signing` while the passkey is asked for, `sending` from there until
   * Solana has settled it. The screen says which and its buttons do nothing:
   * on 14 Dec 2026 the approve screen sat unchanged through the wait and
   * every tap asked for the passkey again.
   */
  busy: 'signing' | 'sending' | null;
}

export type Sign = (permit: AllowancePermit, latest: LatestPermit) => Promise<Signed<SignedPermit>>;
export type SetRun = Dispatch<SetStateAction<RunState>>;
export type RefsRef = RefObject<Refs>;

export function emptyRefs(): Refs {
  return {
    draft: null,
    permit: null,
    shown: null,
    pending: null,
    previous: null,
    stop: null,
    home: null,
    asked: false,
    signing: false,
  };
}

export function emptyRun(): RunState {
  return {
    review: null,
    note: null,
    summary: null,
    exits: null,
    exitNote: false,
    left: null,
    busy: null,
  };
}

/** A new try takes the last one's note with it. */
export function busyWith(setRun: SetRun, busy: RunState['busy']): void {
  setRun((run) => ({ ...run, busy, note: busy === null ? run.note : null }));
}

export function noted(setRun: SetRun, note: SetupNote): void {
  setRun((run) => ({ ...run, note }));
}

/** Forgets an earlier draft, so a new one never shows or approves the amounts of the last. */
export function startOver(refs: RefsRef, setRun: SetRun): void {
  refs.current = { ...emptyRefs(), signing: refs.current.signing };
  setRun((run) => ({ ...emptyRun(), busy: run.busy }));
}

export function session(wallet: string): Address | null {
  return isAddress(wallet) ? wallet : null;
}
