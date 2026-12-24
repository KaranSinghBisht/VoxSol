import type { Address } from '@solana/kit';
import { Permission, type AllowanceView } from '@voxsol/allowance';
import type { ObservedChange } from '@voxsol/solana/observe';
import { POLL_INTERVAL_MS } from '@/features/send/send-state';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { AllowanceBalances } from '../balances';
import type { GateCode } from '../gate/constants';
import type { ExitResult } from '../gate/commit';
import type { ExitFollow } from '../exit/stop-slot';
import type { JournalEntry, JournalRead } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import type { ExitChoices, ExitFacts, SentAllowance } from '../gate/types';
import type { SubmitFailure } from '../exit/exit-sentences';
import { createExitMachine, type ExitMachine } from '../exit/exit-state';
import type { ExitScreen } from '../exit/exit-view';
import { addressOf } from './helpers';

/**
 * A fake chain, journal and passkey for the exit machine. Tests call the
 * machine. A helper the machine never calls cannot keep a test green.
 */

export const CONFIG = addressOf(3);

/** How long the harness holds a wallet read when `slowWallet` is set. */
export const SLOW_WALLET_MS = 60_000;
const WALLET = addressOf(2);
const DEVICE = addressOf(4);

interface Flags {
  roles: boolean;
  spend: boolean;
  height: bigint | null;
  fee: bigint;
  continues: boolean;
  remaining: number[];
  removed: number[];
  sheet: PermitSummary['operation'];
  staleIn: number;
  refusal: GateCode | null;
  throwGate: boolean;
  reads: number;
  holdFollow: boolean;
  holdGate: boolean;
  holdDelete: boolean;
  deleteThrows: boolean;
  signFailure: SigningFailure | null;
  changeOnSign: boolean;
  refuseOnSign: GateCode | null;
  balancesFail: boolean;
  submitCode: SubmitFailure | null;
  closed: boolean;
  walletSol: bigint;
  roleAll: boolean;
  ownRole: boolean;
  device: Address | null;
  /** The next device-key load never answers. Later loads answer as usual. */
  hangNextAddress: boolean;
  /** The device-key store cannot be read. */
  deviceUnreadable: boolean;
  /** The sweep gate refuses, so the key stays. */
  sweepFails: boolean;
  /** The wallet lamport read waits on the clock, so a test can move the exit on first. */
  slowWallet: boolean;
  floatLamports: bigint | null;
  /** Configs this browser started. Empty means a successful read of none. */
  started: Address[];
  mainLamports: bigint;
  entries: JournalEntry[];
  journal: () => Promise<JournalRead>;
  recall: () => Promise<boolean>;
  discover: 'account' | 'hang' | 'empty' | 'throw';
  enabled: boolean;
  journaled: boolean;
  accepted: boolean;
  verdict: ExitFollow['verdict'];
  /** Verdict for a sweep follow. The stop keeps `verdict`. */
  sweepVerdict: ExitFollow['verdict'];
  /** Following the sweep throws after it was submitted. */
  sweepFollowThrows: boolean;
  holdSweep: boolean;
  /** The device balance read throws. */
  floatThrows: boolean;
  /** Context slot of the device balance read. Older than the stop slot is unknown. */
  balanceSlot: bigint;
  /** Sweep polls resolve without waiting on the clock, so forty of them can finish. */
  eagerDelay: boolean;
  /**
   * Poll gap for an undecided sweep. Zero resolves at once, and the forty-first
   * wait stays on the clock so a missing cap does not spin forever.
   */
  sweepPollMs: number | null;
  /** The device balance read waits this long on the clock. Zero does not wait. */
  floatDelayMs: number;
  /** Latest finalized slot. Null means a zero balance has no pin when the stop slot is missing. */
  finalizedSlot: bigint | null;
  /** A second account that this version cannot read. It may still hold the key. */
  unreadableAccount: boolean;
  /** Holds each discovery until `releaseDiscover` lets the oldest one answer. */
  holdDiscover: boolean;
  /** Device lamports after a sweep this session followed as final. */
  floatAfterSweep: bigint;
  /** When set, a sweep follow reports this slot instead of the default settled slot. */
  sweepSlot: bigint | null;
  /** Holds a sweep follow until `releaseSweepFollow`. */
  holdSweepFollow: boolean;
  /**
   * Device-key loads that still succeed before the store answers unreadable.
   * Null leaves `deviceUnreadable` in charge.
   */
  deviceReadsLeft: number | null;
}

function funds(lamports: bigint): AllowanceBalances {
  return {
    wallet: addressOf(9),
    walletLamports: lamports,
    rentExemptMinimum: 890_880n,
    wrappedSol: null,
    tokens: [],
    stuck: [],
  };
}

function observed(flags: Flags): ObservedChange {
  return {
    movements: [],
    fee: { payer: WALLET, paidByUser: true, base: 5_000n, priority: 0n },
    deposits: {
      intoOwnAccounts: 0n,
      refundedFromOwnAccounts: 0n,
      openedForOthers: [],
      openedOwnAccounts: [],
    },
    authorityChanges: [],
    closedAccounts: [],
    wallet: { lamportsBefore: flags.walletSol, lamportsAfter: flags.walletSol },
    accounts: flags.closed ? [closedToken()] : [],
  };
}

/** A token account that existed before the exit and is gone after. Not a main-wallet close. */
function closedToken(): ObservedChange['accounts'][number] {
  return {
    address: addressOf(8),
    before: {
      lamports: 2_000_000n,
      programOwner: addressOf(1),
      executable: false,
      dataLength: 165,
      token: {
        mint: addressOf(7),
        owner: addressOf(9),
        amount: 0n,
        delegate: null,
        delegatedAmount: 0n,
        isNative: false,
        closeAuthority: null,
        extensions: new Uint8Array(),
      },
    },
    after: null,
    userControlled: true,
  };
}

function oneRole(authority: Address | null, all: boolean) {
  return {
    id: 1,
    authorityType: 0,
    authority,
    programs: [],
    tokens: [],
    contacts: [],
    otherPermissions: all ? [Permission.All] : [],
  };
}

function allowanceView(flags: Flags): AllowanceView {
  const roles = flags.roleAll
    ? [oneRole(null, true)]
    : flags.ownRole
      ? [oneRole(DEVICE, false)]
      : [];
  return {
    root: WALLET,
    rentClaimer: null,
    nextRoleId: 2,
    tailKinds: [],
    slot: 1n,
    roles,
  };
}

function clock(start = 1_000_000) {
  let now = start;
  const tasks: { at: number; run: () => void; done: boolean }[] = [];
  return {
    now: () => now,
    schedule(run: () => void, ms: number) {
      const task = { at: now + ms, run, done: false };
      tasks.push(task);
      return () => {
        task.done = true;
      };
    },
    delay(ms: number) {
      return new Promise<void>((resolve) => {
        tasks.push({ at: now + ms, run: resolve, done: false });
      });
    },
    advance(ms: number) {
      now += ms;
      const due = tasks.filter((task) => !task.done && task.at <= now);
      for (const task of due) {
        task.done = true;
        task.run();
      }
    },
  };
}

export function permitOf(
  flags: Flags,
  now: number,
  operation: PermitSummary['operation'],
): AllowancePermit {
  const summary: PermitSummary = {
    operation,
    config: CONFIG,
    signer: WALLET,
    observed: observed(flags),
    feeLamports: flags.fee,
    leftBehind: [],
    stuck: [],
    staleAtMs: now + flags.staleIn,
    removedRoleIds: flags.removed,
    remainingRoleIds: flags.remaining,
    rentTo: WALLET,
    continues: flags.continues,
  };
  return { summary };
}

export function followed(verdict: ExitFollow['verdict'], slot?: bigint | null): ExitFollow {
  const settled = verdict === 'final' || verdict === 'landed_failed';
  return {
    verdict,
    pollAfterMs: verdict === 'undecided' ? POLL_INTERVAL_MS : null,
    submitTimeoutMs: 15_000,
    slot: slot === undefined ? (settled ? 80n : null) : slot,
  };
}

/** The stop removed this phone's role, so the next scan may sweep. */
export function releaseRole(made: { flags: Pick<Flags, 'roles' | 'ownRole' | 'roleAll'> }): void {
  made.flags.roles = false;
  made.flags.ownRole = false;
  made.flags.roleAll = false;
}

function wire(): SentAllowance {
  return {
    signature: 'sig-stop',
    operation: 'stop',
    config: CONFIG,
    signedWire: new Uint8Array([1]),
    lifeBound: 300n,
  };
}

export function saved(): JournalEntry {
  return {
    userId: 'user',
    operation: 'stop',
    config: CONFIG,
    signature: 'sig-stop',
    signedWire: new Uint8Array([1]),
    lastValidBlockHeight: 10n,
    committedAtMs: 1,
  };
}

export function keysOf(screen: ExitScreen): string[] {
  if (screen.kind !== 'shown') return [];
  return screen.statuses.map((status) => status.key);
}

export function activeOf(screen: ExitScreen) {
  if (screen.kind !== 'shown') throw new Error(screen.kind);
  const block = screen.blocks[0];
  if (block?.kind !== 'active') throw new Error(block?.kind ?? 'none');
  return block;
}

export function world(patch: Partial<Flags> = {}) {
  const calls = {
    discover: 0,
    balance: 0,
    delete: 0,
    sign: 0,
    submit: 0,
    follow: 0,
    resend: 0,
    sweep: 0,
    stop: 0,
    home: 0,
    both: 0,
    order: [] as string[],
    walletReads: 0,
    facts: null as ExitFacts | null,
    permits: [] as AllowancePermit[],
    submitted: [] as AllowancePermit[],
    choices: [] as ExitChoices[],
    handed: null as AllowancePermit | null,
  };
  const flags: Flags = {
    roles: true,
    spend: true,
    height: 1000n,
    fee: 5_000n,
    continues: false,
    remaining: [],
    removed: [1],
    sheet: 'stop',
    staleIn: 1_000_000,
    refusal: null,
    throwGate: false,
    reads: 1,
    holdFollow: false,
    holdGate: false,
    holdDelete: false,
    deleteThrows: false,
    signFailure: null,
    changeOnSign: false,
    refuseOnSign: null,
    balancesFail: false,
    submitCode: null,
    closed: false,
    walletSol: 2_000_000_000n,
    roleAll: false,
    ownRole: true,
    device: DEVICE,
    hangNextAddress: false,
    deviceUnreadable: false,
    sweepFails: false,
    slowWallet: false,
    floatLamports: 50_000n,
    started: [],
    mainLamports: 2_000_000_000n,
    entries: [],
    journal: () => Promise.resolve({ status: 'empty' }),
    recall: () => Promise.resolve(false),
    discover: 'account',
    enabled: false,
    journaled: true,
    accepted: true,
    verdict: 'final',
    sweepVerdict: 'final',
    sweepFollowThrows: false,
    holdSweep: false,
    floatThrows: false,
    balanceSlot: 1_000n,
    eagerDelay: false,
    sweepPollMs: null,
    floatDelayMs: 0,
    finalizedSlot: null,
    unreadableAccount: false,
    holdDiscover: false,
    floatAfterSweep: 0n,
    sweepSlot: null,
    holdSweepFollow: false,
    deviceReadsLeft: null,
    ...patch,
  };
  if (patch.journal === undefined) {
    flags.journal = () => {
      if (flags.entries.length === 0) return Promise.resolve({ status: 'empty' });
      return Promise.resolve({ status: 'ok', entries: [...flags.entries] });
    };
  }
  const cleared = new Set<string>();
  const time = clock();
  let sweepPolls = 0;
  let markWalletRead: () => void = () => undefined;
  const walletRead =
    patch.slowWallet === true
      ? new Promise<void>((resolve) => {
          markWalletRead = resolve;
        })
      : null;
  let releaseFollow: (result: ExitFollow) => void = () => undefined;
  let releaseSweepFollow: (result: ExitFollow) => void = () => undefined;
  let sweepSubmitted = false;
  let sweepLanded = false;
  const sweepWaiters: Array<() => void> = [];
  const discoverWaiters: Array<() => void> = [];
  let releaseGate: (result: ExitResult) => void = () => undefined;
  let finishDelete: () => void = () => undefined;
  let markDeleteStarted: () => void = () => undefined;
  const deleteStarted = new Promise<void>((resolve) => {
    markDeleteStarted = resolve;
  });
  async function gated(
    kind: 'stop' | 'home' | 'both',
    read: () => Promise<ExitFacts | null>,
    choices?: ExitChoices,
  ): Promise<ExitResult> {
    if (kind === 'stop') calls.stop += 1;
    if (kind === 'home') calls.home += 1;
    if (kind === 'both') calls.both += 1;
    if (choices !== undefined) calls.choices.push(choices);
    if (flags.holdGate)
      return new Promise((resolve) => {
        releaseGate = resolve;
      });
    if (flags.throwGate) throw new Error('gate');
    for (let index = 0; index < flags.reads; index += 1) calls.facts = await read();
    if (flags.refusal !== null) return { ok: false, code: flags.refusal };
    const operation = kind === 'home' ? 'move_home' : flags.sheet;
    const permit = permitOf(flags, time.now(), operation);
    calls.permits.push(permit);
    return { ok: true, permit };
  }
  const machine: ExitMachine = createExitMachine({
    userId: 'user',
    wallet: WALLET,
    enabled: flags.enabled,
    now: () => time.now(),
    schedule: (run, ms) => time.schedule(run, ms),
    delay: (ms) => {
      if (flags.sweepPollMs === 0 && ms === 0) {
        sweepPolls += 1;
        if (sweepPolls > 40) return time.delay(60_000);
        return Promise.resolve();
      }
      return flags.eagerDelay ? Promise.resolve() : time.delay(ms);
    },
    discover: () => {
      calls.discover += 1;
      const answer = () => {
        if (flags.discover === 'hang') return new Promise<never>(() => undefined);
        if (flags.discover === 'throw') return Promise.reject(new Error('rpc'));
        if (flags.discover === 'empty') {
          return Promise.resolve({ ok: true as const, accounts: [], nextAbsent: null });
        }
        const accounts = [
          {
            kind: 'ours' as const,
            n: 0,
            config: CONFIG,
            hasRoles: flags.roles,
            rentClaimer: null,
            view: allowanceView(flags),
            data: new Uint8Array(),
          },
          ...(flags.unreadableAccount
            ? [{ kind: 'unreadable' as const, n: 1, config: addressOf(8) }]
            : []),
        ];
        return Promise.resolve({
          ok: true as const,
          accounts,
          nextAbsent: null,
        });
      };
      if (!flags.holdDiscover) return answer();
      return new Promise<Awaited<ReturnType<typeof answer>>>((resolve, reject) => {
        discoverWaiters.push(() => {
          answer().then(resolve, reject);
        });
      });
    },
    balances: () => {
      calls.balance += 1;
      if (flags.balancesFail)
        return Promise.resolve({ ok: false as const, problem: 'unavailable' });
      return Promise.resolve({
        ok: true as const,
        balances: funds(flags.spend ? 2_000_000_000n : 890_880n),
        unexpected: [],
      });
    },
    recall: () => flags.recall(),
    deviceAddress: () => {
      if (flags.deviceReadsLeft !== null) {
        if (flags.deviceReadsLeft <= 0) return Promise.resolve({ status: 'unreadable' as const });
        flags.deviceReadsLeft -= 1;
      } else if (flags.deviceUnreadable) {
        return Promise.resolve({ status: 'unreadable' as const });
      }
      if (flags.hangNextAddress) {
        flags.hangNextAddress = false;
        return new Promise<{ status: 'found'; address: Address }>(() => undefined);
      }
      if (flags.device === null) return Promise.resolve({ status: 'absent' as const });
      return Promise.resolve({ status: 'found' as const, address: flags.device });
    },
    startedConfigs: () => Promise.resolve(flags.started),
    finalizedSlot: () => Promise.resolve(flags.finalizedSlot),
    lamportsOf: (address, minSlot) => {
      const answer = (): Promise<bigint | null> => {
        if (address === WALLET && flags.slowWallet) {
          calls.walletReads += 1;
          markWalletRead();
          return time.delay(SLOW_WALLET_MS).then(() => flags.mainLamports);
        }
        if (address === WALLET) return Promise.resolve(flags.mainLamports);
        if (flags.device !== null && address === flags.device) {
          if (flags.floatThrows) return Promise.reject(new Error('rpc'));
          if (typeof minSlot === 'bigint' && flags.balanceSlot < minSlot)
            return Promise.resolve(null);
          const pinned = sweepLanded && typeof minSlot === 'bigint';
          const held = pinned ? flags.floatAfterSweep : flags.floatLamports;
          return Promise.resolve(held);
        }
        return Promise.resolve(null);
      };
      if (flags.floatDelayMs > 0 && flags.device !== null && address === flags.device) {
        return time.delay(flags.floatDelayMs).then(() => answer());
      }
      return answer();
    },
    journal: {
      get: async () => {
        const read = await flags.journal();
        if (read.status === 'empty') return read;
        const entries = read.entries.filter((entry) => !cleared.has(entry.signature));
        if (read.status === 'corrupt') return { ...read, entries };
        if (entries.length === 0) return { status: 'empty' as const };
        return { status: 'ok' as const, entries };
      },
      remove: () => Promise.resolve(false),
    },
    deleteKey: () => {
      calls.order.push('delete-started');
      markDeleteStarted();
      return new Promise<void>((resolve, reject) => {
        const finish = () => {
          if (flags.deleteThrows) {
            reject(new Error('idb'));
            return;
          }
          calls.order.push('delete');
          calls.delete += 1;
          resolve();
        };
        if (flags.holdDelete) {
          finishDelete = finish;
          return;
        }
        finish();
      });
    },
    gateStop: (read) => gated('stop', read),
    gateMoveHome: (read, choices) => gated('home', read, choices),
    gateStopAndHome: (read, choices) => gated('both', read, choices),
    gateSweep: () => {
      calls.sweep += 1;
      const done = () => {
        if (flags.sweepFails) return { ok: false as const, code: 'sweep_remainder' as const };
        return { ok: true as const, permit: permitOf(flags, time.now(), 'sweep') };
      };
      if (!flags.holdSweep) return Promise.resolve(done());
      return new Promise<ReturnType<typeof done>>((resolve) => {
        sweepWaiters.push(() => {
          resolve(done());
        });
      });
    },
    signSweep: (permit) => {
      calls.order.push('sign-device');
      return Promise.resolve({
        ok: true as const,
        value: { permit, bytes: new Uint8Array([3]) },
      });
    },
    sign: async (_permit, latest) => {
      calls.order.push('sign');
      calls.sign += 1;
      if (flags.signFailure !== null) return { ok: false as const, failure: flags.signFailure };
      if (flags.changeOnSign) flags.fee = 42_000n;
      if (flags.refuseOnSign !== null) flags.refusal = flags.refuseOnSign;
      const handed = await latest();
      if (handed === null) return { ok: false as const, failure: 'withheld' as const };
      calls.handed = handed;
      return { ok: true as const, value: { permit: handed, bytes: new Uint8Array([2]) } };
    },
    submit: (permit) => {
      calls.submit += 1;
      calls.submitted.push(permit);
      if (permit.summary.operation === 'sweep') sweepSubmitted = true;
      if (flags.submitCode !== null && permit.summary.operation !== 'sweep') {
        return Promise.resolve({ ok: false as const, code: flags.submitCode });
      }
      return Promise.resolve({
        ok: true as const,
        sent: { ...wire(), operation: permit.summary.operation },
        journaled: flags.journaled,
        accepted: flags.accepted,
        rejected: false,
      });
    },
    follow: (sent) => {
      calls.follow += 1;
      const finish = (result: ExitFollow) => {
        if (result.verdict !== 'undecided') {
          cleared.add(sent.signature);
          const index = flags.entries.findIndex((entry) => entry.signature === sent.signature);
          if (index >= 0) flags.entries.splice(index, 1);
        }
        if (sent.operation === 'sweep' && result.verdict === 'final' && sweepSubmitted) {
          sweepLanded = true;
        }
        return result;
      };
      const sweepLook = (result: ExitFollow): ExitFollow => {
        if (sent.operation !== 'sweep' || flags.sweepSlot === null) return result;
        return { ...result, slot: flags.sweepSlot };
      };
      if (sent.operation === 'sweep' && flags.holdSweepFollow) {
        return new Promise<ExitFollow>((resolve) => {
          releaseSweepFollow = (result) => {
            resolve(finish(sweepLook(result)));
          };
        });
      }
      if (flags.holdFollow && sent.operation !== 'sweep') {
        return new Promise<ExitFollow>((resolve) => {
          releaseFollow = (result) => {
            resolve(finish(result));
          };
        });
      }
      if (sent.operation === 'sweep' && flags.sweepFollowThrows) {
        return Promise.reject(new Error('the follow broke'));
      }
      const verdict = sent.operation === 'sweep' ? flags.sweepVerdict : flags.verdict;
      const result = followed(verdict);
      const poll =
        sent.operation === 'sweep' && verdict === 'undecided' && flags.sweepPollMs !== null
          ? flags.sweepPollMs
          : result.pollAfterMs;
      return Promise.resolve(finish(sweepLook({ ...result, pollAfterMs: poll })));
    },
    resend: () => {
      calls.resend += 1;
      return Promise.resolve({ ok: true as const, sent: wire(), accepted: true });
    },
    height: () => Promise.resolve(flags.height),
    language: () => 'en',
    prices: () => null,
  });
  return {
    machine,
    time,
    calls,
    flags,
    walletRead,
    deleteStarted,
    releaseFollow: (result: ExitFollow) => {
      releaseFollow(result);
    },
    releaseSweepFollow: (result: ExitFollow) => {
      releaseSweepFollow(result);
    },
    releaseDiscover: () => {
      const finish = discoverWaiters.shift();
      finish?.();
    },
    releaseSweep: () => {
      const waiting = sweepWaiters.splice(0, sweepWaiters.length);
      for (const finish of waiting) finish();
    },
    releaseGate: (result: ExitResult) => {
      releaseGate(result);
    },
    releaseDelete: () => {
      finishDelete();
    },
  };
}

export async function ready(
  made: ReturnType<typeof world>,
  ask: 'stop' | 'home' | 'both' = 'stop',
) {
  made.machine.start();
  await made.machine.settled();
  made.machine.begin(CONFIG, ask);
  await made.machine.settled();
}

/** Lets the held sweep reach the chain, and any second tap that got through. */
export async function turn(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
