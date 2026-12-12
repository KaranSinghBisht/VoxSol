export type SetupPhase =
  | 'card'
  | 'intro'
  | 'who'
  | 'amount'
  | 'check'
  | 'approve'
  | 'again'
  | 'halfway'
  | 'confirming'
  | 'uncertain';

export interface SetupState {
  readonly userId: string;
  readonly wallet: string;
  readonly phase: SetupPhase;
  readonly selected: readonly string[];
  readonly forgetKey: boolean;
  readonly mayTap: boolean;
  readonly approvalIndex: number;
  readonly changes: readonly string[];
  /** How many times this step's permit has been asked for again. */
  readonly attempt: number;
  /** The permit could not be loaded, so the sheet offers another try and the exits. */
  readonly permitFailed: boolean;
}

export type SetupEvent =
  | { readonly type: 'open' }
  | { readonly type: 'next' }
  | { readonly type: 'nobody' }
  | { readonly type: 'toggle'; readonly address: string }
  | { readonly type: 'preset'; readonly written: boolean; readonly forgetKey: boolean }
  | { readonly type: 'permit'; readonly changes: readonly string[] }
  | { readonly type: 'landed'; readonly last: boolean }
  | { readonly type: 'pin_failed' }
  | { readonly type: 'halfway' }
  | { readonly type: 'uncertain' }
  | { readonly type: 'failed' }
  | { readonly type: 'retry' }
  | { readonly type: 'close' }
  | { readonly type: 'begin' }
  | { readonly type: 'identity'; readonly userId: string; readonly wallet: string };

const NEXT: Partial<Record<SetupPhase, SetupPhase>> = {
  card: 'intro',
  intro: 'who',
  who: 'amount',
  amount: 'check',
};

export function initialSetup(userId: string, wallet: string): SetupState {
  return {
    userId,
    wallet,
    phase: 'card',
    selected: [],
    forgetKey: false,
    mayTap: false,
    approvalIndex: 0,
    changes: [],
    attempt: 0,
    permitFailed: false,
  };
}

/**
 * The key for one permit load. A new attempt is a new key, so the load runs
 * again. A permit that is already in hand is not loaded again.
 */
export function loadKey(
  phase: SetupPhase,
  step: number,
  attempt: number,
  loaded: boolean,
): string | null {
  if (phase !== 'approve' || loaded) return null;
  return `${String(step)}:${String(attempt)}`;
}

/** Halfway offers both exits. A key the browser may drop still offers Stop, from any step. */
export function setupOffers(state: SetupState): readonly ('stop' | 'move_home')[] {
  if (state.phase === 'halfway') return ['stop', 'move_home'];
  if (state.forgetKey) return ['stop'];
  return [];
}

function toggle(selected: readonly string[], address: string): readonly string[] {
  if (selected.includes(address)) return selected.filter((item) => item !== address);
  if (selected.length >= 3) return selected;
  return [...selected, address];
}

function close(state: SetupState): SetupState {
  if (state.phase === 'halfway' || state.phase === 'confirming' || state.phase === 'uncertain') {
    return state;
  }
  if (state.approvalIndex > 0) return { ...state, phase: 'halfway' };
  return initialSetup(state.userId, state.wallet);
}

function begin(state: SetupState): SetupState {
  if (state.phase !== 'check' || !state.mayTap) return state;
  return { ...state, phase: 'approve', approvalIndex: 0, changes: [] };
}

function advance(state: SetupState, event: SetupEvent): SetupState {
  if (event.type === 'open') return { ...state, phase: 'intro' };
  if (event.type === 'nobody') return { ...state, selected: [], phase: 'amount' };
  if (event.type === 'toggle') return { ...state, selected: toggle(state.selected, event.address) };
  if (event.type === 'next') {
    const phase = NEXT[state.phase];
    return phase === undefined ? state : { ...state, phase };
  }
  if (event.type === 'landed') {
    if (event.last) return { ...state, phase: 'confirming' };
    return { ...state, phase: 'approve', approvalIndex: state.approvalIndex + 1 };
  }
  return state;
}

/**
 * In memory only. A different person, a sign-out, or another wallet drops it.
 * A preset that was not written leaves the tap closed. A permit is ignored
 * until that write has succeeded. Closing after a step has landed offers the exits.
 */
export function reduceSetup(state: SetupState, event: SetupEvent): SetupState {
  if (event.type === 'identity') {
    const same = event.userId === state.userId && event.wallet === state.wallet;
    return same ? state : initialSetup(event.userId, event.wallet);
  }
  if (event.type === 'pin_failed' || event.type === 'halfway')
    return { ...state, phase: 'halfway' };
  if (event.type === 'uncertain') return { ...state, phase: 'uncertain' };
  if (event.type === 'failed') return { ...state, permitFailed: true };
  if (event.type === 'retry') return { ...state, attempt: state.attempt + 1, permitFailed: true };
  if (event.type === 'close') return close(state);
  if (event.type === 'begin') return begin(state);
  if (event.type === 'preset') {
    if (!event.written) return state;
    return { ...state, mayTap: true, forgetKey: event.forgetKey };
  }
  if (event.type === 'permit') {
    if (!state.mayTap) return state;
    const cleared = { ...state, permitFailed: false };
    if (event.changes.length > 0) return { ...cleared, phase: 'again', changes: event.changes };
    return { ...cleared, phase: 'approve', changes: [] };
  }
  return advance(state, event);
}
