import type { Address } from '@solana/kit';
import { BLOCKHASH_SLOTS, RECHECK_SLOTS, STALE_LEAD_MS } from './exit-clock';
import {
  again,
  back,
  begin,
  choose,
  focus,
  forget,
  resend,
  resumeOpen,
  retry,
  start,
} from './exit-flow';
import { bringFloat, confirm, removeKey } from './exit-sign';
import {
  createBox,
  inFlight,
  render,
  settled,
  subscribe,
  type ExitMachineDeps,
} from './exit-runtime';
import type { ExitAsk, ExitScreen } from './exit-view';

export { BLOCKHASH_SLOTS, RECHECK_SLOTS, STALE_LEAD_MS };
export type { ExitMachineDeps, SignResult } from './exit-runtime';

export interface ExitMachine {
  screen(): ExitScreen;
  subscribe(listener: () => void): () => void;
  start(): void;
  begin(config: Address, ask: ExitAsk): void;
  confirm(): void;
  choose(choices: Parameters<typeof choose>[1]): void;
  back(): void;
  /** Looks again: at the chain, and at a step that is still open. */
  retry(): void;
  /** Starts the exit that did not go through once more. */
  again(): void;
  resend(): void;
  removeKey(): void;
  bringFloat(): void;
  forget(): void;
  focus(): void;
  settled(except?: string): Promise<void>;
  inFlight(): readonly string[];
}

/** The exit from idle through a permit, a signature, and what the chain says afterwards. */
export function createExitMachine(deps: ExitMachineDeps): ExitMachine {
  const box = createBox(deps);
  box.afterJournal = () => {
    resumeOpen(box);
  };
  return {
    screen: () => render(box),
    subscribe: (listener) => subscribe(box, listener),
    start: () => {
      start(box);
    },
    begin: (config, ask) => {
      begin(box, config, ask);
    },
    confirm: () => {
      confirm(box);
    },
    choose: (choices) => {
      choose(box, choices);
    },
    back: () => {
      back(box);
    },
    retry: () => {
      retry(box);
    },
    again: () => {
      again(box);
    },
    resend: () => {
      resend(box);
    },
    removeKey: () => {
      removeKey(box);
    },
    bringFloat: () => {
      bringFloat(box);
    },
    forget: () => {
      forget(box);
    },
    focus: () => {
      focus(box);
    },
    settled: (except) => settled(box, except),
    inFlight: () => inFlight(box),
  };
}
