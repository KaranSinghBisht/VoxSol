import type { PrepareDeps } from './prepare-send';
import type { SendApi } from './send-api';
import type { AfterSignatureChain } from './send-follow-view';
import { IDLE, type SendState } from './send-state';

/** Everything the send controller needs from the page, injected so tests drive it by hand. */
export interface SendControllerDeps extends PrepareDeps {
  readonly api: SendApi;
  /** This browser's own RPC, the only thing that decides a signed send's outcome. */
  readonly chain: AfterSignatureChain;
  /** setTimeout, returning its cancel; a stand-in in tests. */
  readonly schedule: (task: () => void, ms: number) => () => void;
  /** Told once a send is final, so the portfolio reads fresh balances. */
  readonly onFinalized: () => void;
}

/**
 * The controller's state and its steps. Every action starts a new step;
 * an answer or timer of an earlier step is dropped, so a slow reply can
 * never move a send the user cancelled or restarted.
 */
export interface Flow {
  readonly deps: SendControllerDeps;
  readonly state: () => SendState;
  /** Starts a new step and returns its token; earlier steps' answers and timers are dropped. */
  readonly step: () => number;
  readonly isCurrent: (token: number) => boolean;
  /** Moves to `next` if `token` is still the current step. */
  readonly set: (token: number, next: SendState) => void;
  /** Runs `task` after `ms`, if `token` is still the current step then. */
  readonly later: (token: number, ms: number, task: () => void) => void;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Drops every step and timer: the section has gone. The state and its
   * listeners stay, so a component that mounts again (React's development
   * mode does this once) finds the controller where it was.
   */
  readonly close: () => void;
}

export function createFlow(deps: SendControllerDeps): Flow {
  let state: SendState = IDLE;
  let current = 0;
  let timers: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const clearTimers = () => {
    for (const cancel of timers) cancel();
    timers = [];
  };
  return {
    deps,
    state: () => state,
    step: () => {
      current += 1;
      clearTimers();
      return current;
    },
    isCurrent: (token) => token === current,
    set: (token, next) => {
      if (token !== current) return;
      state = next;
      for (const listener of listeners) listener();
    },
    later: (token, ms, task) => {
      if (token !== current) return;
      const run = () => {
        if (token === current) task();
      };
      timers.push(deps.schedule(run, ms));
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      current += 1;
      clearTimers();
    },
  };
}
