'use client';

import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { useBrowserChain } from '@/features/chain/chain-provider';
import type { BookEntry } from '@/features/contacts/verify-book';
import { useSigner } from '@/features/signing/use-signer';
import type { AmountText } from './amounts';
import { loadKey, type SetupEvent, type SetupState } from './model';
import { requestStep } from './request-step';
import {
  armExits,
  emptyRefs,
  emptyRun,
  loadPermit,
  startApprove,
  startExit,
  storeArmed,
  type Bag,
  type RunState,
} from './run-actions';
import type { AmountBase } from './use-amount';

export interface RunView extends RunState {
  onApprove: () => void;
  onStop: () => void;
  onMoveHome: () => void;
  onConfirm: () => void;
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

type Refs = RefObject<ReturnType<typeof emptyRefs>>;
type SetRun = Dispatch<SetStateAction<RunState>>;

function bagOf(input: RunInput, chain: Bag['chain']): Bag {
  return { amounts: input.amounts, contacts: input.contacts, base: input.base, chain };
}

function useArm(
  phase: SetupState['phase'],
  userId: string,
  wallet: string,
  bag: RefObject<Bag>,
  base: AmountBase | null,
  refs: Refs,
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
  refs: Refs,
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

function useExits(
  screen: string,
  wallet: string,
  chain: Bag['chain'],
  refs: Refs,
  setRun: SetRun,
): void {
  useEffect(() => {
    if (screen !== 'exits' && screen !== 'retry') return;
    let live = true;
    void armExits(wallet, chain, refs, setRun, () => live);
    return () => {
      live = false;
    };
  }, [screen, wallet, chain, refs, setRun]);
}

function useRunEffects(
  input: RunInput,
  chain: Bag['chain'],
  bagRef: RefObject<Bag>,
  refs: Refs,
  setRun: SetRun,
  liveRef: RefObject<boolean>,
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
  useExits(input.screen, input.wallet, chain, refs, setRun);
}

/** Wires the draft, the approvals, and the exits. The tap handlers call the signer immediately. */
export function useSetupRun(input: RunInput): RunView {
  const chain = useBrowserChain();
  const signer = useSigner();
  const refs = useRef(emptyRefs());
  const live = useRef(true);
  const [run, setRun] = useState(emptyRun);
  const bag = useRef<Bag>(bagOf(input, chain));
  useRunEffects(input, chain, bag, refs, setRun, live);
  const sign = signer.signAllowance;
  const still = (): boolean => live.current;
  return {
    ...run,
    onApprove: () => {
      void startApprove(
        input.state.approvalIndex,
        input.userId,
        input.wallet,
        chain,
        sign,
        refs,
        input.dispatch,
        setRun,
        still,
      );
    },
    onStop: () => {
      startExit('stop', input.userId, input.wallet, chain, sign, refs, setRun, still);
    },
    onMoveHome: () => {
      startExit('home', input.userId, input.wallet, chain, sign, refs, setRun, still);
    },
    onConfirm: () => {
      input.dispatch({ type: 'permit', changes: [] });
    },
  };
}
