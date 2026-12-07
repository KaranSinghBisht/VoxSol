// What the Swig account says, for a person: the root, the rent claimer, and
// each role with its key, the programs it may call, and per token and per
// contact the cap, what has been spent, the window the counter sits in, and
// what is left at a given slot, refills included. Counters on the chain go
// stale (Swig refills them only when someone spends), so "left now" comes
// from src/windows.ts, which the tests hold to the program's own behaviour.

import type { Address } from '@solana/kit';

import { Permission, type DecodedAction } from '../actions';
import { decodeSwigState, type SwigRole } from '../state';
import { availableAt, refillSlot, type RecurringCounter, type WindowRule } from '../windows';

export interface WindowView {
  /** Trade caps use fixed windows aligned to slot 0; contact caps roll from the refilling spend. */
  readonly rule: WindowRule;
  readonly windowSlots: bigint;
  readonly limit: bigint;
  /** Spent in the window the counter sits in at the slot read. */
  readonly spent: bigint;
  /** Left in that window, refills included. */
  readonly available: bigint;
  /** The first slot of that window. */
  readonly windowStart: bigint;
  /** The first slot at which the window holds its full cap again; null if it already does. */
  readonly refillsAt: bigint | null;
}

export interface TokenView {
  readonly mint: Address;
  /** The recurring cap (TokenRecurringLimit), if the role has one for this token. */
  readonly window: WindowView | null;
  /** What is left of the total (TokenLimit), if the role has one. It only goes down. */
  readonly total: bigint | null;
  /** What the role may spend of this token right now: the lower of the window and the total. */
  readonly leftNow: bigint;
  /** The slot at which `leftNow` next rises; null if only the root can raise it. */
  readonly risesAt: bigint | null;
}

export interface ContactView {
  readonly mint: Address;
  /** The contact's token account, which is what Swig matches. */
  readonly destination: Address;
  readonly window: WindowView;
  /** The lower of this contact's window and the role's total for the token. */
  readonly leftNow: bigint;
  readonly risesAt: bigint | null;
}

export interface RoleView {
  readonly id: number;
  readonly authorityType: number;
  readonly authority: Address | null;
  /** Programs the role may sign for (Program actions). */
  readonly programs: readonly Address[];
  readonly tokens: readonly TokenView[];
  readonly contacts: readonly ContactView[];
  /** Every other permission the role holds, by Swig's number (7 is All). */
  readonly otherPermissions: readonly number[];
}

export interface AllowanceView {
  /** Role 0's key: the main wallet in VoxSol. */
  readonly root: Address | null;
  readonly rentClaimer: Address | null;
  readonly nextRoleId: number;
  readonly roles: readonly RoleView[];
  readonly tailKinds: readonly number[];
  /** The slot this view was computed for. */
  readonly slot: bigint;
}

function windowView(counter: RecurringCounter, rule: WindowRule, slot: bigint): WindowView {
  const stale = slot - counter.lastReset > counter.window;
  const available = availableAt(counter, slot);
  let windowStart = counter.lastReset;
  if (stale) {
    windowStart = rule === 'fixed' ? (slot / counter.window) * counter.window : slot;
  }
  return {
    rule,
    windowSlots: counter.window,
    limit: counter.limit,
    spent: counter.limit - available,
    available,
    windowStart,
    refillsAt: available < counter.limit ? refillSlot(counter) : null,
  };
}

function lower(a: bigint | null, b: bigint | null): bigint {
  if (a === null || b === null) {
    return a ?? b ?? 0n;
  }
  return a < b ? a : b;
}

/** The window refill raises what is left only if the total does not bind first. */
function risesAt(window: WindowView | null, total: bigint | null): bigint | null {
  if (window === null || window.refillsAt === null) {
    return null;
  }
  return total === null || total > window.available ? window.refillsAt : null;
}

function totalFor(actions: readonly DecodedAction[], mint: Address): bigint | null {
  const found = actions.find((a) => a.kind === 'tokenLimit' && a.mint === mint);
  return found?.kind === 'tokenLimit' ? found.remaining : null;
}

function tokenViews(actions: readonly DecodedAction[], slot: bigint): TokenView[] {
  const mints = [
    ...new Set(
      actions.flatMap((a) =>
        a.kind === 'tokenRecurringLimit' || a.kind === 'tokenLimit' ? [a.mint] : [],
      ),
    ),
  ];
  return mints.map((mint) => {
    const recurring = actions.find((a) => a.kind === 'tokenRecurringLimit' && a.mint === mint);
    const window =
      recurring?.kind === 'tokenRecurringLimit' ? windowView(recurring, 'fixed', slot) : null;
    const total = totalFor(actions, mint);
    const leftNow = lower(window?.available ?? null, total);
    return { mint, window, total, leftNow, risesAt: risesAt(window, total) };
  });
}

function contactViews(actions: readonly DecodedAction[], slot: bigint): ContactView[] {
  return actions.flatMap((a) => {
    if (a.kind !== 'tokenRecurringDestinationLimit') {
      return [];
    }
    const window = windowView(a, 'rolling', slot);
    const total = totalFor(actions, a.mint);
    const leftNow = lower(window.available, total);
    return [
      {
        mint: a.mint,
        destination: a.destination,
        window,
        leftNow,
        risesAt: risesAt(window, total),
      },
    ];
  });
}

const LIMIT_KINDS: readonly DecodedAction['kind'][] = [
  'program',
  'tokenLimit',
  'tokenRecurringLimit',
  'tokenRecurringDestinationLimit',
];

function otherPermissions(actions: readonly DecodedAction[]): number[] {
  return actions.flatMap((a) => {
    if (LIMIT_KINDS.includes(a.kind)) {
      return [];
    }
    if (a.kind === 'other') {
      return [a.permission];
    }
    return [a.kind === 'solLimit' ? Permission.SolLimit : Permission.SolRecurringLimit];
  });
}

function roleView(role: SwigRole, slot: bigint): RoleView {
  const { actions } = role;
  return {
    id: role.id,
    authorityType: role.authorityType,
    authority: role.authority,
    programs: actions.flatMap((a) => (a.kind === 'program' ? [a.programId] : [])),
    tokens: tokenViews(actions, slot),
    contacts: contactViews(actions, slot),
    otherPermissions: otherPermissions(actions),
  };
}

/** Reads a Swig config account's data as of `slot`. Throws on data that is not a Swig config. */
export function readAllowance(data: Uint8Array, slot: bigint): AllowanceView {
  const state = decodeSwigState(data);
  const root = state.roles.find((r) => r.id === 0)?.authority ?? null;
  return {
    root,
    rentClaimer: state.rentClaimer,
    nextRoleId: state.nextRoleId,
    roles: state.roles.map((role) => roleView(role, slot)),
    tailKinds: state.tailKinds,
    slot,
  };
}
