'use client';

import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject } from 'react';
import { useBrowserChain } from '@/features/chain/chain-provider';
import type { BookEntry } from '@/features/contacts/verify-book';
import { useSigner } from '@/features/signing/use-signer';
import type { AmountText } from './amounts';
import { watchLanding } from './landing-view';
import { loadKey, type SetupEvent, type SetupState } from './model';
import { requestStep } from './request-step';
import { loadPermit, startApprove, storeArmed, type Bag } from './run-actions';
import { armExits, startExit } from './run-exits';
import { emptyRefs, emptyRun, type RefsRef, type RunState, type SetRun } from './run-state';
import type { AmountBase } from './use-amount';

export interface RunView extends RunState {
  onApprove: () => void;
  onStop: () => void;
  onMoveHome: () => void;
  onConfirm: () => void;
  /** Loads this step afresh, after it was refused or could not be loaded. */
  onRetry: () => void;
  /** Looks for the ways out again, after they could not be read. */
  onLookAgain: () => void;
}

interface RunInput {
  readonly userId: string;
  readonly wallet: string;
  readonly state: SetupState;
  readonly dispatch: Dispatch<SetupEvent>;
  readonly screen: string;
  readonly amounts: AmountText;
  readonly contacts: readonly BookEntry[];
  readonly base: AmountBase | null;
}

function bagOf(input: RunInput, chain: Bag['chain']): Bag {
  return { amounts: input.amounts, contacts: input.contacts, base: input.base, chain };
}

function useArm(
  phase: SetupState['phase'],
  userId: string,
  wallet: string,
  bag: RefObject<Bag>,
  base: AmountBase | null,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
): void {
  const armed = useRef(false);
  useEffect(() => {
    if (phase !== 'check') {
      armed.current = false;
      return;
    }
    if (base === null || armed.current) return;
    armed.current = true;
    let live = true;
    void storeArmed(userId, wallet, bag.current, refs, dispatch, setRun, () => live);
    return () => {
      live = false;
    };
  }, [phase, base, userId, wallet, bag, refs, dispatch, setRun]);
}

function useStep(
  phase: SetupState['phase'],
  step: number,
  attempt: number,
  userId: string,
  wallet: string,
  chain: Bag['chain'],
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
): void {
  const key = loadKey(phase, step, attempt, refs.current.permit !== null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    void loadPermit(userId, wallet, step, chain, refs, dispatch, setRun, () => live, requestStep);
    return () => {
      live = false;
    };
  }, [key, step, userId, wallet, chain, refs, dispatch, setRun]);
}

/** Whether the screen offers Stop and Move home, so they have to be ready. */
function wantsExits(screen: string, landed: boolean): boolean {
  return screen === 'exits' || (screen === 'retry' && landed);
}

/** Gets the ways out ready while they are on screen, and again when the allowance changes. */
function useExits(
  wanted: boolean,
  look: number,
  userId: string,
  wallet: string,
  chain: Bag['chain'],
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
): void {
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void armExits(userId, wallet, chain, refs, dispatch, setRun, () => live);
    return () => {
      live = false;
    };
  }, [wanted, look, userId, wallet, chain, refs, dispatch, setRun]);
}

/** Counts the times to look for the ways out again: when asked to, and when the allowance changed. */
function useLook(): readonly [number, () => void] {
  const [look, setLook] = useState(0);
  const again = useCallback(() => {
    setLook((times) => times + 1);
  }, []);
  useEffect(() => watchLanding(again), [again]);
  return [look, again];
}

function useRunEffects(
  input: RunInput,
  chain: Bag['chain'],
  bagRef: RefObject<Bag>,
  refs: RefsRef,
  setRun: SetRun,
  liveRef: RefObject<boolean>,
  look: number,
): void {
  useEffect(() => {
    bagRef.current = bagOf(input, chain);
  }, [input, chain, bagRef]);
  useEffect(
    () => () => {
      liveRef.current = false;
    },
    [liveRef],
  );
  useArm(
    input.state.phase,
    input.userId,
    input.wallet,
    bagRef,
    input.base,
    refs,
    input.dispatch,
    setRun,
  );
  useStep(
    input.state.phase,
    input.state.approvalIndex,
    input.state.attempt,
    input.userId,
    input.wallet,
    chain,
    refs,
    input.dispatch,
    setRun,
  );
  const wanted = wantsExits(input.screen, input.state.approvalIndex > 0);
  useExits(wanted, look, input.userId, input.wallet, chain, refs, input.dispatch, setRun);
}

/** Wires the draft, the approvals, and the exits. The tap handlers call the signer immediately. */
export function useSetupRun(input: RunInput): RunView {
  const chain = useBrowserChain();
  const signer = useSigner();
  const refs = useRef(emptyRefs());
  const live = useRef(true);
  const [run, setRun] = useState(emptyRun);
  const [look, lookAgain] = useLook();
  const bag = useRef<Bag>(bagOf(input, chain));
  useRunEffects(input, chain, bag, refs, setRun, live, look);
  const sign = signer.signAllowance;
  const still = (): boolean => live.current;
  const { userId, wallet, dispatch } = input;
  const leave = (kind: 'stop' | 'home'): void => {
    startExit(kind, userId, wallet, chain, sign, refs, dispatch, setRun, still);
  };
  return {
    ...run,
    onApprove: () => {
      const step = input.state.approvalIndex;
      void startApprove(step, userId, wallet, chain, sign, refs, dispatch, setRun, still);
    },
    onStop: () => {
      leave('stop');
    },
    onMoveHome: () => {
      leave('home');
    },
    onConfirm: () => {
      dispatch({ type: 'permit', changes: [] });
    },
    onRetry: () => {
      // A permit in hand is not loaded again (`loadKey`), and this one was refused.
      refs.current.permit = null;
      refs.current.shown = null;
      dispatch({ type: 'retry' });
    },
    onLookAgain: lookAgain,
  };
}
