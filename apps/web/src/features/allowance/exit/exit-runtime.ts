import type { Address } from '@solana/kit';
import type { Discovery } from '@voxsol/allowance';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { LatestPermit } from '@/features/signing/sign-allowance';
import { hasSpendableFunds, type BalancesResult } from '../balances';
import type { ExitResult } from '../gate/commit';
import type { GateCode } from '../gate/constants';
import type { Journal } from '../gate/journal';
import type { Delay } from '../gate/journal-wait';
import type { AllowancePermit } from '../gate/permit';
import type { SweepResult } from '../gate/sweep';
import type { ResendResult, SubmitResult } from '../gate/submit';
import type { ExitChoices, ExitFacts, SentAllowance } from '../gate/types';
import type { PriceBook } from '../prices';
import { floatMayLeave, idleFloat } from './device-guard';
import { holdsDevice, type RoleFact } from './exit-capabilities';
import type { ExitFollow } from './stop-slot';
import {
  exitScreen,
  neutralStop,
  type ExitAsk,
  type ExitScreen,
  type ExitStatus,
  type ScreenMode,
  type UnfinishedView,
  type ViewAccount,
} from './exit-view';
import { sheetOf, solAmount } from './sheet-lines';

export type SignResult =
  | {
      readonly ok: true;
      readonly value: { readonly permit: AllowancePermit; readonly bytes: Uint8Array };
    }
  | { readonly ok: false; readonly failure: SigningFailure };

/** Why `latest` handed back null. The sheet reads this once the passkey has returned. */
export type Withhold =
  | null
  | { readonly kind: 'changed'; readonly permit: AllowancePermit }
  | { readonly kind: 'refused'; readonly code: GateCode }
  | { readonly kind: 'unavailable' };

/** What a fresh read of this browser's device key found. A throw is not "no key". */
export type DeviceLook =
  | { readonly status: 'found'; readonly address: Address }
  | { readonly status: 'absent' }
  | { readonly status: 'unreadable' };

export interface ExitMachineDeps {
  readonly userId: string;
  readonly wallet: Address;
  readonly enabled: boolean;
  readonly now: () => number;
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly delay: Delay;
  readonly discover: () => Promise<Discovery>;
  readonly balances: (config: Address) => Promise<BalancesResult>;
  readonly recall: () => Promise<boolean>;
  /** This browser's device key, loaded again on every call. Absent only when the store says so. */
  readonly deviceAddress: () => Promise<DeviceLook>;
  /**
   * Lamports at an address. Null when the read fails. A missing account is zero.
   * `minSlot`, when set, asks for a node at that slot or later. An older answer is null.
   */
  readonly lamportsOf: (address: Address, minSlot?: bigint | null) => Promise<bigint | null>;
  /** The latest finalized slot, or null when that read fails. A zero balance needs it when no stop slot was kept. */
  readonly finalizedSlot: () => Promise<bigint | null>;
  /** Configs this browser started. `failed` when the preset or the journal could not be read. */
  readonly startedConfigs: () => Promise<readonly Address[] | 'failed'>;
  readonly journal: Pick<Journal, 'get' | 'remove'>;
  readonly deleteKey: () => Promise<void>;
  readonly gateStop: (read: () => Promise<ExitFacts | null>) => Promise<ExitResult>;
  readonly gateMoveHome: (
    read: () => Promise<ExitFacts | null>,
    choices: ExitChoices,
  ) => Promise<ExitResult>;
  readonly gateStopAndHome: (
    read: () => Promise<ExitFacts | null>,
    choices: ExitChoices,
  ) => Promise<ExitResult>;
  readonly sign: (permit: AllowancePermit, latest: LatestPermit) => Promise<SignResult>;
  /** The fee float, after a stop is final. No passkey: the stop already consented. */
  readonly gateSweep: (config: Address, device: Address, balance: bigint) => Promise<SweepResult>;
  readonly signSweep: (permit: AllowancePermit) => Promise<SignResult>;
  readonly submit: (permit: AllowancePermit, signed: Uint8Array) => Promise<SubmitResult>;
  readonly follow: (sent: SentAllowance) => Promise<ExitFollow>;
  readonly resend: (sent: SentAllowance) => Promise<ResendResult>;
  readonly height: () => Promise<bigint | null>;
  /** Read at render, so a language change reaches the sheet without a new machine. */
  readonly language: () => 'en' | 'hi';
  readonly prices: () => PriceBook | null;
}

export type Phase = 'idle' | 'preparing' | 'ready' | 'signing' | 'sending' | 'following' | 'paused';

export interface Memory {
  phase: Phase;
  scan: 'pending' | 'failed' | 'ready';
  accounts: ViewAccount[];
  unfinished: UnfinishedView[];
  corrupt: boolean;
  remembers: boolean;
  /** The device key loaded on the last scan. Null until that scan applies, and when there is no key. */
  deviceAddress: Address | null;
  /** Lamports on that key. Null when the chain read failed or there is no key. */
  floatLamports: bigint | null;
  /** Configs this browser started. `unknown` until that record is read, and when the read fails. */
  started: readonly Address[] | 'unknown';
  stopPreferred: Address[];
  proving: Address[];
  notices: ExitStatus[];
  permit: AllowancePermit | null;
  ask: ExitAsk | null;
  config: Address | null;
  choices: ExitChoices;
  held: boolean;
  refreshing: boolean;
  changed: boolean;
  sent: SentAllowance | null;
  open: SentAllowance[];
  blocked: Set<string>;
  /** The last Stop's delete failed. Cleared when a delete succeeds, or the store says the key is absent. */
  keyLeft: boolean;
  /** The store could not be read, so the key may still be on this phone. A later success does not clear this. */
  keyUncertain: boolean;
  /** The device key that held the role, captured before the stop removed it. Null when this phone did not hold it. */
  heldDevice: Address | null;
  /**
   * The store had a key while a role was still on the scan, and that role was
   * not this key. It is not the fee key, so a later re-read does not sweep it.
   */
  keyNotOurs: boolean;
  /** Fee money that did not come home. The amount is null when the balance could not be read. */
  floatNotice: { readonly amount: string | null } | null;
  /** The slot a stop was seen final at. The delete's balance read must be at least this far along. */
  stopSlot: bigint | null;
  /** A sweep is in flight. A second tap, including one during the automatic sweep, does not start another. */
  sweeping: boolean;
  /** A sweep was sent and has not settled. Not the sentence used when the money is known to have stayed. */
  sweepUnknown: boolean;
  /** The stop was on a permission this phone did not give the AI. Null until that stop is known. */
  stopNeutral: boolean | null;
  /** The signed permit closed allowance token accounts. A landed failure then retries with closing off. */
  closing: boolean;
  /** An exit landed, and what follows it is not done: the scan, and the fee money's way home. */
  settling: boolean;
  polls: number;
  homeDone: boolean;
  epoch: number;
  scanId: number;
}

export interface ExitBox {
  readonly deps: ExitMachineDeps;
  memory: Memory;
  withhold: Withhold;
  started: boolean;
  staleCancel: (() => void) | null;
  refreshId: number;
  readonly timers: (() => void)[];
  readonly listeners: Set<() => void>;
  readonly running: Map<Promise<void>, string>;
  /** Called after a scan applies the journal, so an open row can be followed. */
  afterJournal: (() => void) | null;
  /** A resumed row being followed without taking the phase. Null when none is. */
  background: { readonly signature: string; readonly epoch: number } | null;
  /** How many scans an exit is waiting for, and whether another look was asked for meanwhile. */
  awaited: number;
  lookAfter: boolean;
}

export function blankMemory(): Memory {
  return {
    phase: 'idle',
    scan: 'pending',
    accounts: [],
    unfinished: [],
    corrupt: false,
    remembers: false,
    deviceAddress: null,
    floatLamports: null,
    started: 'unknown',
    stopPreferred: [],
    proving: [],
    notices: [],
    permit: null,
    ask: null,
    config: null,
    choices: { unwrapSol: true, closeTokenAccounts: true },
    held: false,
    refreshing: false,
    changed: false,
    sent: null,
    open: [],
    blocked: new Set(),
    keyLeft: false,
    keyUncertain: false,
    heldDevice: null,
    keyNotOurs: false,
    floatNotice: null,
    stopSlot: null,
    sweeping: false,
    sweepUnknown: false,
    stopNeutral: null,
    closing: false,
    settling: false,
    polls: 0,
    homeDone: false,
    epoch: 0,
    scanId: 0,
  };
}

export function createBox(deps: ExitMachineDeps): ExitBox {
  return {
    deps,
    memory: blankMemory(),
    withhold: null,
    started: false,
    staleCancel: null,
    refreshId: 0,
    timers: [],
    listeners: new Set(),
    running: new Map(),
    afterJournal: null,
    background: null,
    awaited: 0,
    lookAfter: false,
  };
}

export function notify(box: ExitBox): void {
  for (const listener of box.listeners) listener();
}

export function live(box: ExitBox, epoch: number): boolean {
  return epoch === box.memory.epoch;
}

export function track(box: ExitBox, label: string, work: () => Promise<void>): void {
  const promise = work();
  box.running.set(promise, label);
  void promise.finally(() => {
    box.running.delete(promise);
  });
}

export function later(box: ExitBox, ms: number, run: () => void): () => void {
  const cancel = box.deps.schedule(run, ms);
  box.timers.push(cancel);
  return cancel;
}

export function clearStale(box: ExitBox): void {
  box.staleCancel?.();
  box.staleCancel = null;
}

export function clearTimers(box: ExitBox): void {
  clearStale(box);
  for (const cancel of box.timers) cancel();
  box.timers.length = 0;
}

export function oursAt(
  account: ViewAccount,
  config: Address,
): Extract<ViewAccount, { kind: 'ours' }> | null {
  if (account.kind !== 'ours' || account.config !== config) return null;
  return account;
}

export function trimPreferred(box: ExitBox): void {
  box.memory.stopPreferred = box.memory.stopPreferred.filter((config) =>
    box.memory.accounts.some((account) => oursAt(account, config)?.hasRoles === true),
  );
}

export function hasRoles(box: ExitBox, config: Address): boolean {
  return box.memory.accounts.some((account) => oursAt(account, config)?.hasRoles === true);
}

export function hasMoney(box: ExitBox, config: Address): boolean {
  for (const account of box.memory.accounts) {
    const ours = oursAt(account, config);
    if (ours !== null && ours.balances !== null && hasSpendableFunds(ours.balances)) return true;
  }
  return false;
}

function modeOf(phase: Phase): ScreenMode {
  if (phase === 'ready') return 'sheet';
  if (phase === 'paused') return 'paused';
  if (phase === 'idle') return 'quiet';
  return 'busy';
}

/** The notices whose button starts a sweep. They wait while one is on its way. */
const SWEEPS: ReadonlySet<ExitStatus['key']> = new Set([
  'floatStayed',
  'keyNotRemoved',
  'keyMayRemain',
]);

/** Unless a sweep already spoke for it, fee money no allowance needs is said to be here. */
function noticesOf(box: ExitBox): ExitStatus[] {
  const { notices, sweeping, sweepUnknown } = box.memory;
  if (sweeping) return notices.filter((status) => !SWEEPS.has(status.key));
  const left = sweepUnknown ? null : idleFloat(box);
  if (left === null || notices.some((status) => SWEEPS.has(status.key))) return [...notices];
  return [...notices, { key: 'floatStayed', amount: solAmount(left) }];
}

function statusesOf(box: ExitBox): ExitStatus[] {
  const { phase, proving, settling, sweeping } = box.memory;
  const list = noticesOf(box);
  if (phase === 'preparing') list.push({ key: 'preparing' });
  if (phase === 'signing') list.push({ key: 'signing' });
  if (phase === 'sending') list.push({ key: 'sending' });
  if (phase === 'following' || settling || sweeping) list.push({ key: 'following' });
  if (proving.length > 0) list.push({ key: 'recheck' });
  return list;
}

function rolesAt(box: ExitBox, config: Address): readonly RoleFact[] {
  for (const account of box.memory.accounts) {
    if (account.kind === 'ours' && account.config === config) return account.roles;
  }
  return [];
}

/**
 * The fee float is this device's key, read from the chain. It comes home with
 * a stop of the role that uses it, and with money whose key has no role yet.
 */
function floatOf(
  box: ExitBox,
  config: Address,
  operation: string,
): { floatAmount: string | null; floatStays: boolean } {
  const { deviceAddress, floatLamports: lamports } = box.memory;
  const unused = deviceAddress !== null && floatMayLeave(box, deviceAddress) && lamports !== 0n;
  const stays =
    operation === 'move_home' ? unused : holdsDevice(rolesAt(box, config), deviceAddress);
  const amount = stays && lamports !== null ? solAmount(lamports) : null;
  return { floatAmount: amount, floatStays: stays };
}

export function render(box: ExitBox): ExitScreen {
  const mode = modeOf(box.memory.phase);
  const permit = box.memory.permit;
  const sheet =
    mode === 'sheet' && permit !== null
      ? sheetOf({
          summary: permit.summary,
          choices: box.memory.choices,
          language: box.deps.language(),
          prices: box.deps.prices(),
          ...floatOf(box, permit.summary.config, permit.summary.operation),
          changed: box.memory.changed,
          neutral: neutralStop(
            box.memory.accounts,
            permit.summary.config,
            box.memory.deviceAddress,
          ),
          held: box.memory.held,
          refreshing: box.memory.refreshing,
          pastStale: box.deps.now() >= permit.summary.staleAtMs,
        })
      : null;
  return exitScreen({
    scan: box.memory.scan,
    enabled: box.deps.enabled,
    remembers: box.memory.remembers,
    deviceAddress: box.memory.deviceAddress,
    started: box.memory.started,
    accounts: box.memory.accounts,
    unfinished: box.memory.unfinished,
    corrupt: box.memory.corrupt,
    stopPreferred: box.memory.stopPreferred,
    proving: box.memory.proving,
    mode,
    again: box.memory.ask !== null && box.memory.config !== null,
    statuses: statusesOf(box),
    sheet,
  });
}

export function subscribe(box: ExitBox, listener: () => void): () => void {
  box.listeners.add(listener);
  return () => {
    box.listeners.delete(listener);
  };
}

export async function settled(box: ExitBox, except?: string): Promise<void> {
  const waiting = () => [...box.running].filter(([, label]) => label !== except);
  for (let left = waiting(); left.length > 0; left = waiting()) {
    await Promise.allSettled(left.map(([promise]) => promise));
  }
}

export function inFlight(box: ExitBox): readonly string[] {
  return [...box.running.values()];
}
