import type { PrepareDeps } from './prepare-send';
import type { SendApi } from './send-api';
import type { AfterSignatureChain } from './send-follow-view';
import type { SendLock } from './send-lock';
import { IDLE, type SendState } from './send-state';
import type { SignedMemory } from './signed-memory';

/** Everything the send controller needs from the page, injected so tests drive it by hand. */
export interface SendControllerDeps extends PrepareDeps {
  readonly api: SendApi;
  /** This browser's own RPC, the only thing that decides a signed send's outcome. */
  readonly chain: AfterSignatureChain;
  /** setTimeout, returning its cancel; a stand-in in tests. */
  readonly schedule: (task: () => void, ms: number) => () => void;
  /** Told once a send is final, so the portfolio reads fresh balances. */
  readonly onFinalized: () => void;
  /** The signatures this browser made, kept across reloads (signed-memory.ts). */
  readonly signed: SignedMemory;
  /** Takes turns with this browser's other tabs on a proposal's signed send (send-lock.ts). */
  readonly lock: SendLock;
}

/**
 * The controller's state and its steps. Every action starts a new step;
 * an answer or timer of an earlier step is dropped, so a slow reply can
 * never move a send the user cancelled or restarted. Generic over the
 * state and the deps, so the swap controller (features/swap) runs on the
 * same machinery; `Flow` is the send's.
 */
export interface StateFlow<S, D> {
  readonly deps: D;
  readonly state: () => S;
  /** Starts a new step and returns its token; earlier steps' answers and timers are dropped. */
  readonly step: () => number;
  readonly isCurrent: (token: number) => boolean;
  /** Moves to `next` if `token` is still the current step. */
  readonly set: (token: number, next: S) => void;
  /** Runs `task` after `ms`, if `token` is still the current step then. */
  readonly later: (token: number, ms: number, task: () => void) => void;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Runs `work` (an async step: a route call, a check, a signature, a chain
   * read) and remembers it while it is in flight, under `label`. Steps
   * handle their own failures; an unexpected rejection is left unhandled,
   * so error reporting sees it.
   */
  readonly track: (label: string, work: () => Promise<unknown>) => void;
  /**
   * Resolves once nothing tracked is in flight, steps started meanwhile
   * included; with `except`, steps under that label are not waited for.
   */
  readonly settled: (except?: string) => Promise<void>;
  /** The labels of the steps in flight now, for a test that wants to say what is pending. */
  readonly inFlight: () => readonly string[];
  /**
   * Drops every step and timer: the section has gone. The state and its
   * listeners stay, so a component that mounts again (React's development
   * mode does this once) finds the controller where it was.
   */
  readonly close: () => void;
}

/** The send controller's flow. */
export type Flow = StateFlow<SendState, SendControllerDeps>;

/** The steps in flight, by label: what `settled` waits on. */
function createTracker(): Pick<Flow, 'track' | 'settled' | 'inFlight'> {
  const running = new Map<Promise<unknown>, string>();
  return {
    track: (label, work) => {
      const promise = work();
      running.set(promise, label);
      void promise.finally(() => running.delete(promise));
    },
    settled: async (except) => {
      const waiting = () => [...running].filter(([, label]) => label !== except);
      for (let left = waiting(); left.length > 0; left = waiting()) {
        await Promise.allSettled(left.map(([promise]) => promise));
      }
    },
    inFlight: () => [...running.values()],
  };
}

export function createFlow(deps: SendControllerDeps): Flow {
  return createStateFlow(deps, IDLE);
}

/** A flow over any state, starting at `idle`; `deps.schedule` runs its timers. */
export function createStateFlow<S, D extends Pick<SendControllerDeps, 'schedule'>>(
  deps: D,
  idle: S,
): StateFlow<S, D> {
  let state: S = idle;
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
    ...createTracker(),
    close: () => {
      current += 1;
      clearTimers();
    },
  };
}
