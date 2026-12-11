import type { Address } from '@solana/kit';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { LatestPermit } from '@/features/signing/sign-allowance';
import { hasSpendableFunds, type BalancesResult } from '../balances';
import type { Discovery } from '../discover';
import type { ExitResult } from '../gate/commit';
import type { GateCode } from '../gate/constants';
import type { FollowResult } from '../gate/follow';
import type { Journal } from '../gate/journal';
import type { Delay } from '../gate/journal-wait';
import type { AllowancePermit } from '../gate/permit';
import type { ResendResult, SubmitResult } from '../gate/submit';
import type { ExitChoices, ExitFacts, SentAllowance } from '../gate/types';
import { holdsDevice, type RoleFact } from './exit-capabilities';
import {
  exitScreen,
  type ExitAsk,
  type ExitScreen,
  type ExitStatus,
  type ScreenMode,
  type UnfinishedView,
  type ViewAccount,
} from './exit-view';
import { sheetOf, solAmount, type PriceBook } from './sheet-lines';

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
  /** This browser's device key, loaded again on every call. Null when there is none. */
  readonly deviceAddress: () => Promise<Address | null>;
  /** Lamports at an address. Null when the read fails. A missing account is zero. */
  readonly lamportsOf: (address: Address) => Promise<bigint | null>;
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
  readonly submit: (permit: AllowancePermit, signed: Uint8Array) => Promise<SubmitResult>;
  readonly follow: (sent: SentAllowance) => Promise<FollowResult>;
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
  /** The last Stop's delete failed or timed out. Said only after a complete stop, and cleared when another exit begins. */
  keyLeft: boolean;
  /** The signed permit closed allowance token accounts. A landed failure then retries with closing off. */
  closing: boolean;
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
    closing: false,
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

function statusesOf(memory: Memory): ExitStatus[] {
  const list = [...memory.notices];
  if (memory.phase === 'preparing') list.push({ key: 'preparing' });
  if (memory.phase === 'sending') list.push({ key: 'sending' });
  if (memory.phase === 'following') list.push({ key: 'following' });
  if (memory.proving.length > 0) list.push({ key: 'recheck' });
  return list;
}

function rolesAt(box: ExitBox, config: Address): readonly RoleFact[] {
  for (const account of box.memory.accounts) {
    if (account.kind === 'ours' && account.config === config) return account.roles;
  }
  return [];
}

/** The fee float is this device's key, read from the chain. A move home does not show it. */
function floatOf(
  box: ExitBox,
  config: Address,
  operation: string,
): { floatAmount: string | null; floatStays: boolean } {
  const stays =
    operation !== 'move_home' && holdsDevice(rolesAt(box, config), box.memory.deviceAddress);
  const lamports = box.memory.floatLamports;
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
    accounts: box.memory.accounts,
    unfinished: box.memory.unfinished,
    corrupt: box.memory.corrupt,
    stopPreferred: box.memory.stopPreferred,
    proving: box.memory.proving,
    mode,
    statuses: statusesOf(box.memory),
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
