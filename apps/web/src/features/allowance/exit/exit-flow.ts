import type { Address } from '@solana/kit';
import type { ClassifiedAccount } from '@voxsol/allowance';
import { CHANGED_HOLD_MS, MAX_POLLS, POLL_INTERVAL_MS } from '@/features/send/send-state';
import { hasSpendableFunds } from '../balances';
import type { ExitResult } from '../gate/commit';
import { EXIT_NETWORK_FEE, type GateCode } from '../gate/constants';
import type { AllowancePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import type { ExitFacts, SentAllowance } from '../gate/types';
import { RECHECK_SLOTS, STALE_LEAD_MS } from './exit-clock';
import { movesMoney, refusalKind } from './exit-refusal';
import { isExitCode } from './exit-sentences';
import { rescanLanding, watchLanding } from '../setup/landing-view';
import { lookAgain, scanNow, startScan } from './exit-scan';
import { exitOwns, neutralStop, type ExitAsk, type ExitStatus } from './exit-view';
import { bringFloatHome, deviceNotices, markSweepUnknown, sweepMissed } from './float-home';
import { choicesKept, summaryChanged } from './sheet-lines';
import {
  blankMemory,
  clearStale,
  clearTimers,
  hasMoney,
  hasRoles,
  later,
  live,
  notify,
  oursAt,
  render,
  track,
  type ExitBox,
} from './exit-runtime';

interface Heard {
  readonly hear: () => void;
  readonly stop: () => void;
}
const landingHeard = new WeakMap<ExitBox, Heard>();

const KEPT: ReadonlySet<ExitStatus['key']> = new Set([
  'mfa',
  'tookAWhile',
  'closeFailed',
  'keyNotRemoved',
  'keyMayRemain',
  'floatStayed',
  'sweepUnknown',
]);

/** A failed balance read is null balances, not a failed facts read. Stop still runs. */
async function balancesFor(box: ExitBox, config: Address): Promise<ExitFacts['balances']> {
  try {
    const balances = await box.deps.balances(config);
    return balances.ok ? balances.balances : null;
  } catch {
    return null;
  }
}

function reader(box: ExitBox, config: Address): () => Promise<ExitFacts | null> {
  return async () => {
    let found: Awaited<ReturnType<ExitBox['deps']['discover']>>;
    try {
      found = await box.deps.discover();
    } catch {
      return null;
    }
    if (!found.ok) return null;
    const account = found.accounts.find(
      (item): item is Extract<ClassifiedAccount, { kind: 'ours' }> =>
        item.kind === 'ours' && item.config === config,
    );
    if (account === undefined) return null;
    const balances = await balancesFor(box, config);
    return { account, balances, session: box.deps.wallet };
  };
}

function askGate(box: ExitBox, config: Address, ask: ExitAsk): Promise<ExitResult> {
  const read = reader(box, config);
  if (ask === 'stop') return box.deps.gateStop(read);
  if (ask === 'home') return box.deps.gateMoveHome(read, box.memory.choices);
  return box.deps.gateStopAndHome(read, box.memory.choices);
}

export async function gated(
  box: ExitBox,
  config: Address,
  ask: ExitAsk,
): Promise<ExitResult | null> {
  try {
    return await askGate(box, config, ask);
  } catch {
    return null;
  }
}

export function preferStop(box: ExitBox, config: Address | null): void {
  if (config === null || box.memory.stopPreferred.includes(config)) return;
  box.memory.stopPreferred.push(config);
}

function showPermit(box: ExitBox, permit: AllowancePermit): void {
  box.memory.permit = permit;
  box.memory.choices = choicesKept(box.memory.choices, permit.summary.leftBehind);
  box.memory.phase = 'ready';
  box.memory.refreshing = false;
  box.memory.notices = box.memory.notices.filter((status) => KEPT.has(status.key));
  notify(box);
}

function armStale(box: ExitBox, permit: AllowancePermit): void {
  clearStale(box);
  const wait = Math.max(0, permit.summary.staleAtMs - STALE_LEAD_MS - box.deps.now());
  const epoch = box.memory.epoch;
  box.staleCancel = later(box, wait, () => {
    track(box, 'refresh', () => refresh(box, epoch));
  });
}

function armHold(box: ExitBox): void {
  const epoch = box.memory.epoch;
  box.staleCancel = later(box, CHANGED_HOLD_MS, () => {
    if (!live(box, epoch)) return;
    box.memory.held = false;
    notify(box);
    if (box.memory.phase === 'ready' && box.memory.permit !== null)
      armStale(box, box.memory.permit);
  });
}

function refusalNotice(kind: 'chain' | 'wouldFail' | 'ours', code: GateCode): ExitStatus[] {
  if (!isExitCode(code)) return [{ key: 'ourFault', code }];
  if (kind === 'chain') return [{ key: 'chain', code }];
  if (kind === 'wouldFail') return [{ key: 'wouldFail', code }];
  return [{ key: 'ourFault', code }];
}

async function walletLamports(box: ExitBox): Promise<bigint | null> {
  try {
    return await box.deps.lamportsOf(box.deps.wallet);
  } catch {
    return null;
  }
}

export async function onRefusal(
  box: ExitBox,
  code: GateCode,
  ask: ExitAsk,
  config: Address,
): Promise<void> {
  const epoch = box.memory.epoch;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.refreshing = false;
  box.memory.held = false;
  clearStale(box);
  const kind = refusalKind(code);
  if (kind === 'quiet') {
    box.memory.notices = [];
    notify(box);
    startScan(box);
    return;
  }
  if (code === 'simulation_failed') {
    const short = await walletShort(box);
    if (!live(box, epoch)) return;
    if (short) {
      box.memory.notices = [{ key: 'feeShort' }];
      notify(box);
      return;
    }
  }
  if (!live(box, epoch)) return;
  if (kind !== 'chain' && movesMoney(ask)) preferStop(box, config);
  box.memory.notices = refusalNotice(kind, code);
  notify(box);
}

/** Below the gate's own fee: one signature plus the priority cap. Not a literal. */
async function walletShort(box: ExitBox): Promise<boolean> {
  const lamports = await walletLamports(box);
  return lamports !== null && lamports < EXIT_NETWORK_FEE;
}

export function unexpected(box: ExitBox, ask: ExitAsk, config: Address): void {
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.refreshing = false;
  if (movesMoney(ask)) preferStop(box, config);
  box.memory.notices = [{ key: 'ourFault', code: 'unexpected' }];
  notify(box);
}

function refreshCurrent(box: ExitBox, epoch: number, id: number): boolean {
  return live(box, epoch) && id === box.refreshId && box.memory.phase === 'ready';
}

export async function refresh(box: ExitBox, epoch: number): Promise<void> {
  const id = box.refreshId + 1;
  box.refreshId = id;
  const ask = box.memory.ask;
  const config = box.memory.config;
  const previous = box.memory.permit;
  if (!refreshCurrent(box, epoch, id) || previous === null) return;
  if (ask === null || config === null) return;
  box.memory.refreshing = true;
  notify(box);
  const result = await gated(box, config, ask);
  if (!refreshCurrent(box, epoch, id)) return;
  if (result === null) {
    unexpected(box, ask, config);
    return;
  }
  if (!result.ok) {
    await onRefusal(box, result.code, ask, config);
    return;
  }
  applyRefresh(box, previous.summary, result.permit);
}

function applyRefresh(box: ExitBox, previous: PermitSummary, permit: AllowancePermit): void {
  const changed = summaryChanged(previous, permit.summary);
  box.memory.changed = changed;
  box.memory.held = changed;
  showPermit(box, permit);
  if (changed) armHold(box);
  else armStale(box, permit);
}

/** The exit changed after the passkey. Hold the button and show the new facts. */
export function showChanged(box: ExitBox, permit: AllowancePermit): void {
  box.memory.changed = true;
  box.memory.held = true;
  showPermit(box, permit);
  armHold(box);
}

export function begin(box: ExitBox, config: Address, ask: ExitAsk): void {
  if (box.memory.phase !== 'idle' && box.memory.phase !== 'paused') return;
  box.memory.phase = 'preparing';
  box.memory.ask = ask;
  box.memory.config = config;
  // The home step follows a stop whose accounts no longer have roles. Recomputing
  // here would call that stop the AI's. The flag stays as the stop left it.
  if (ask !== 'home') {
    box.memory.stopNeutral = neutralStop(box.memory.accounts, config, box.memory.deviceAddress);
  }
  box.memory.changed = false;
  box.memory.held = false;
  box.memory.closing = false;
  box.memory.permit = null;
  box.memory.notices = box.memory.notices.filter((status) => KEPT.has(status.key));
  clearStale(box);
  const epoch = box.memory.epoch;
  notify(box);
  track(box, 'gate', () => runGate(box, config, ask, epoch));
}

/** Starts the exit that did not go through once more: a fresh read and a new sheet, never the old bytes. */
export function again(box: ExitBox): void {
  const { ask, config } = box.memory;
  if (ask !== null && config !== null) begin(box, config, ask);
}

async function runGate(box: ExitBox, config: Address, ask: ExitAsk, epoch: number): Promise<void> {
  const result = await gated(box, config, ask);
  if (!live(box, epoch)) return;
  if (result === null) {
    unexpected(box, ask, config);
    return;
  }
  if (!result.ok) {
    await onRefusal(box, result.code, ask, config);
    return;
  }
  showPermit(box, result.permit);
  armStale(box, result.permit);
}

export function beginFollow(box: ExitBox, sent: SentAllowance, epoch: number): void {
  box.memory.sent = sent;
  box.memory.polls = 0;
  box.memory.phase = 'following';
  notify(box);
  watch(box, sent, epoch, false);
}

function watch(box: ExitBox, sent: SentAllowance, epoch: number, quiet: boolean): void {
  track(box, 'follow', () => oneLook(box, sent, epoch, quiet));
}

/** A resumed follow must not clear a newer watch of the same signature. */
function releaseQuiet(box: ExitBox, sent: SentAllowance, epoch: number, quiet: boolean): void {
  if (!quiet || box.background === null) return;
  if (box.background.signature !== sent.signature || box.background.epoch !== epoch) return;
  box.background = null;
}

/**
 * A quiet follow owns the screen only while the phase is still idle.
 * Once a Stop has begun, its verdict must not replace that sheet.
 * An old epoch does not clear a watch the new epoch already owns.
 */
function stillCurrent(box: ExitBox, sent: SentAllowance, epoch: number, quiet: boolean): boolean {
  if (!live(box, epoch)) return false;
  if (!quiet || box.memory.phase === 'idle') return true;
  releaseQuiet(box, sent, epoch, true);
  return false;
}

async function oneLook(
  box: ExitBox,
  sent: SentAllowance,
  epoch: number,
  quiet: boolean,
): Promise<void> {
  const look = await box.deps.follow(sent);
  if (!stillCurrent(box, sent, epoch, quiet)) return;
  if (look.verdict === 'undecided') {
    onUndecided(box, sent, epoch, quiet);
    return;
  }
  releaseQuiet(box, sent, epoch, quiet);
  await onVerdict(box, sent, look.verdict, epoch, look.slot);
}

function openQuestion(operation: SentAllowance['operation']): ExitStatus {
  if (operation === 'stop' || operation === 'stop_and_home') return { key: 'unknownStop' };
  return { key: 'unknown' };
}

function onUndecided(box: ExitBox, sent: SentAllowance, epoch: number, quiet: boolean): void {
  box.memory.polls += 1;
  if (box.memory.polls >= MAX_POLLS) {
    releaseQuiet(box, sent, epoch, quiet);
    if (sent.operation === 'sweep') {
      markSweepUnknown(box);
      box.memory.sent = null;
      box.memory.phase = quiet ? 'idle' : 'paused';
      box.memory.permit = null;
      box.memory.notices = deviceNotices(box);
      notify(box);
      return;
    }
    if (!quiet) box.memory.phase = 'paused';
    box.memory.notices = [openQuestion(sent.operation)];
    notify(box);
    return;
  }
  if (!quiet) {
    box.memory.phase = 'following';
    notify(box);
  }
  later(box, POLL_INTERVAL_MS, () => {
    if (stillCurrent(box, sent, epoch, quiet)) watch(box, sent, epoch, quiet);
  });
}

/** What was asked for, as the signed step says it. A setup step is no exit. */
function askOf(operation: SentAllowance['operation']): ExitAsk | null {
  if (operation === 'stop_and_home') return 'both';
  if (operation === 'move_home') return 'home';
  return operation === 'stop' ? 'stop' : null;
}

function giveUp(
  box: ExitBox,
  sent: SentAllowance,
  key: 'failedNothing' | 'failedFee' | 'closeFailed',
): void {
  if (box.memory.permit === null) {
    // After a reload only the signed step says what there is to try again.
    box.memory.ask = askOf(sent.operation);
    box.memory.config = sent.config;
  }
  if (key === 'closeFailed') {
    box.memory.choices = { ...box.memory.choices, closeTokenAccounts: false };
    if (box.memory.ask === 'both') preferStop(box, box.memory.config);
  }
  box.memory.closing = false;
  box.memory.blocked.add(sent.signature);
  box.memory.sent = null;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.notices = key === 'closeFailed' ? [{ key: 'failedFee' }, { key }] : [{ key }];
  notify(box);
  startScan(box);
}

async function finishSweepMiss(
  box: ExitBox,
  verdict: 'landed_failed' | 'never' | 'unconfirmable',
  epoch: number,
): Promise<void> {
  box.memory.sent = null;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  await sweepMissed(box, epoch, verdict);
  if (!live(box, epoch)) return;
  box.memory.notices = deviceNotices(box);
  notify(box);
  startScan(box);
}

async function finishSweepFinal(box: ExitBox, epoch: number): Promise<void> {
  box.memory.sweepUnknown = false;
  box.memory.sent = null;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  await bringFloatAfter(box, epoch, 'sweep');
  if (!live(box, epoch)) return;
  box.memory.notices = deviceNotices(box);
  notify(box);
}

/** Whether nothing else has begun, such as another exit while a scan ran. */
function resting(box: ExitBox): boolean {
  return box.memory.phase === 'idle';
}

/** Whether the account shows that this exit is done. What could not be read does not. */
function shownDone(box: ExitBox, sent: SentAllowance): boolean {
  if (box.memory.scan !== 'ready') return false;
  const account = box.memory.accounts.map((item) => oursAt(item, sent.config)).find(Boolean);
  if (account === undefined || account === null) return false;
  if (stops(sent.operation)) return !account.hasRoles;
  if (sent.operation !== 'move_home' || account.balances === null) return false;
  return !hasSpendableFunds(account.balances);
}

/**
 * Too old to land any more, and the network no longer says whether it did.
 * The account does: a permission that is gone was removed, whoever asks.
 */
async function askAccount(box: ExitBox, sent: SentAllowance, epoch: number): Promise<void> {
  box.memory.sent = null;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.notices = [openQuestion(sent.operation)];
  notify(box);
  await scanNow(box, epoch);
  if (!live(box, epoch) || !resting(box) || !shownDone(box, sent)) return;
  await onFinal(box, sent, epoch);
}

async function onVerdict(
  box: ExitBox,
  sent: SentAllowance,
  verdict: 'final' | 'landed_failed' | 'never' | 'unconfirmable',
  epoch: number,
  slot: bigint | null,
): Promise<void> {
  if (sent.operation === 'sweep' && verdict === 'final') {
    await finishSweepFinal(box, epoch);
    return;
  }
  if (sent.operation === 'sweep' && verdict !== 'final') {
    await finishSweepMiss(box, verdict, epoch);
    return;
  }
  if (verdict === 'landed_failed') {
    giveUp(box, sent, box.memory.closing ? 'closeFailed' : 'failedFee');
    return;
  }
  if (verdict === 'never') {
    giveUp(box, sent, 'failedNothing');
    return;
  }
  if (verdict === 'unconfirmable') {
    await askAccount(box, sent, epoch);
    return;
  }
  if (sent.operation === 'stop' || sent.operation === 'stop_and_home') box.memory.stopSlot = slot;
  await onFinal(box, sent, epoch);
}

function noteHome(box: ExitBox, config: Address): void {
  if (box.memory.scan !== 'ready' || hasMoney(box, config)) return;
  box.memory.homeDone = true;
  if (box.memory.notices.some((status) => status.key === 'doneHome')) return;
  box.memory.notices = [...box.memory.notices, { key: 'doneHome' }];
}

function leftPermission(summary: PermitSummary): boolean {
  return summary.operation !== 'move_home' && summary.remainingRoleIds.length > 0;
}

function stops(operation: string): boolean {
  return operation === 'stop' || operation === 'stop_and_home';
}

/**
 * Whether the fee money follows this exit home. A resumed stop has no permit:
 * the scan, not the permit, decides whether the key may go. Money brought home
 * takes it along too, and there the scan alone decides: a key that still has a
 * role keeps its fee money.
 */
function floatFollows(summary: PermitSummary | null, operation: string): boolean {
  if (operation === 'move_home') return true;
  if (!stops(operation)) return false;
  return summary === null || summary.remainingRoleIds.length === 0;
}

function finalNotices(summary: PermitSummary | null, box: ExitBox): ExitStatus[] {
  if (summary !== null && leftPermission(summary)) {
    const removed = summary.removedRoleIds.length;
    const remaining = summary.remainingRoleIds.length;
    const key = box.memory.stopNeutral === true ? 'partialNeutral' : 'partial';
    return [{ key, done: removed, total: removed + remaining }, ...deviceNotices(box)];
  }
  return [...deviceNotices(box)];
}

async function onFinal(box: ExitBox, sent: SentAllowance, epoch: number): Promise<void> {
  const summary = box.memory.permit?.summary ?? null;
  const operation = summary?.operation ?? sent.operation;
  const config = summary?.config ?? sent.config;
  if (box.memory.stopNeutral === null) {
    const device = box.memory.heldDevice ?? box.memory.deviceAddress;
    box.memory.stopNeutral = neutralStop(box.memory.accounts, config, device);
  }
  box.memory.sent = null;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.settling = true;
  notify(box);
  await scanNow(box, epoch);
  if (!live(box, epoch)) return;
  if (floatFollows(summary, operation)) await bringFloatAfter(box, epoch, 'stop');
  if (!live(box, epoch)) return;
  box.memory.settling = false;
  box.memory.notices = finalNotices(summary, box);
  notify(box);
  tellSetup(box);
  if (summary !== null && leftPermission(summary)) return;
  finishFinal(box, { operation, config, continues: summary?.continues ?? false }, epoch);
}

/** The setup card looks again: an allowance that ended can be set up anew. This card has already looked. */
function tellSetup(box: ExitBox): void {
  rescanLanding(landingHeard.get(box)?.hear);
}

/** An exit that landed. After a reload nothing says whether a step was to follow, so none starts by itself. */
interface Ended {
  readonly operation: string;
  readonly config: Address;
  readonly continues: boolean;
}

function finishFinal(box: ExitBox, ended: Ended, epoch: number): void {
  const { operation, config } = ended;
  const off = !hasRoles(box, config);
  if (off && stops(operation)) startProof(box, config, epoch);
  if (off && box.memory.ask === 'both' && ended.continues && hasMoney(box, config)) {
    begin(box, config, 'home');
    return;
  }
  if (operation === 'move_home' || operation === 'stop_and_home') noteHome(box, config);
  notify(box);
}

function startProof(box: ExitBox, config: Address, epoch: number): void {
  if (!box.memory.proving.includes(config)) box.memory.proving.push(config);
  notify(box);
  track(box, 'proof', () => proofStart(box, epoch));
}

async function proofStart(box: ExitBox, epoch: number): Promise<void> {
  const start = await box.deps.height();
  if (!live(box, epoch)) return;
  armProof(box, start === null ? null : start + RECHECK_SLOTS, epoch);
}

/** A failed recheck stays in proving and is armed again, so the block cannot fall back to off. */
function keepProving(box: ExitBox, target: bigint | null, epoch: number): void {
  if (!box.memory.notices.some((status) => status.key === 'couldNotCheck')) {
    box.memory.notices = [...box.memory.notices, { key: 'couldNotCheck' }];
  }
  notify(box);
  armProof(box, target, epoch);
}

function armProof(box: ExitBox, target: bigint | null, epoch: number): void {
  later(box, POLL_INTERVAL_MS, () => {
    if (live(box, epoch)) track(box, 'proof', () => proofStep(box, target, epoch));
  });
}

async function proofStep(box: ExitBox, target: bigint | null, epoch: number): Promise<void> {
  if (!live(box, epoch)) return;
  if (target === null) {
    const start = await box.deps.height();
    if (!live(box, epoch)) return;
    armProof(box, start === null ? null : start + RECHECK_SLOTS, epoch);
    return;
  }
  const height = await box.deps.height();
  if (!live(box, epoch)) return;
  if (height === null || height <= target) {
    armProof(box, target, epoch);
    return;
  }
  await scanNow(box, epoch);
  if (!live(box, epoch)) return;
  if (box.memory.scan === 'failed') {
    keepProving(box, target, epoch);
    return;
  }
  box.memory.proving = [];
  const rolesRemain = box.memory.accounts.some(
    (account) => account.kind === 'ours' && account.hasRoles,
  );
  const done = box.memory.stopNeutral === true ? 'donePermission' : 'doneStop';
  const already = box.memory.notices.some(
    (status) => status.key === 'doneStop' || status.key === 'donePermission',
  );
  if (!rolesRemain && !already) {
    box.memory.notices = [...box.memory.notices, { key: done }];
  }
  notify(box);
}

/** Follow a resumed row without taking the phase, so Stop can begin at once. */
export function resumeOpen(box: ExitBox): void {
  if (box.memory.phase !== 'idle') return;
  const sent = box.memory.open.find(
    (item) => !box.memory.blocked.has(item.signature) && exitOwns(item.operation),
  );
  if (sent === undefined) return;
  const current = box.background;
  if (
    current !== null &&
    current.signature === sent.signature &&
    current.epoch === box.memory.epoch
  ) {
    return;
  }
  box.background = { signature: sent.signature, epoch: box.memory.epoch };
  box.memory.polls = 0;
  watch(box, sent, box.memory.epoch, true);
}

export function retry(box: ExitBox): void {
  if (box.memory.phase === 'paused' && box.memory.sent !== null) {
    const sent = box.memory.sent;
    const epoch = box.memory.epoch;
    box.memory.polls = 0;
    box.memory.phase = 'following';
    notify(box);
    watch(box, sent, epoch, false);
  } else {
    resumeOpen(box);
  }
  startScan(box);
}

export function resend(box: ExitBox): void {
  if (box.memory.phase !== 'paused' && box.memory.phase !== 'idle') return;
  const held = box.memory.sent;
  const sent =
    held !== null && exitOwns(held.operation) && !box.memory.blocked.has(held.signature)
      ? held
      : box.memory.open.find(
          (item) => !box.memory.blocked.has(item.signature) && exitOwns(item.operation),
        );
  if (sent === undefined) return;
  box.memory.phase = 'sending';
  box.memory.polls = 0;
  const epoch = box.memory.epoch;
  notify(box);
  track(box, 'resend', () => resendSent(box, sent, epoch));
}

/** A step that has settled in the meantime is not sent again: the next look says how it ended. */
async function resendSent(box: ExitBox, sent: SentAllowance, epoch: number): Promise<void> {
  const result = await box.deps.resend(sent);
  if (!live(box, epoch)) return;
  if (!result.ok && result.code === 'chain_unavailable') {
    box.memory.phase = 'paused';
    box.memory.notices = [{ key: 'chain', code: 'chain_unavailable' }];
    notify(box);
    return;
  }
  box.memory.sent = sent;
  box.memory.phase = 'following';
  notify(box);
  watch(box, sent, epoch, false);
}

/** Close the sheet before a signature. While the passkey prompt is open there is nothing to cancel here. */
export function back(box: ExitBox): void {
  if (box.memory.phase !== 'ready') return;
  clearStale(box);
  box.refreshId += 1;
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.held = false;
  box.memory.refreshing = false;
  box.memory.changed = false;
  notify(box);
}

export function choose(box: ExitBox, choices: ExitBox['memory']['choices']): void {
  box.memory.choices = choices;
  if (box.memory.phase !== 'ready') {
    notify(box);
    return;
  }
  clearStale(box);
  const epoch = box.memory.epoch;
  track(box, 'refresh', () => refresh(box, epoch));
}

function bringFloatAfter(box: ExitBox, epoch: number, pass: 'stop' | 'sweep'): Promise<void> {
  return bringFloatHome(box, epoch, true, pass);
}

/** A setup step that landed, or a payment by the AI: the same signal the setup card hears. */
function hearLanding(box: ExitBox): void {
  landingHeard.get(box)?.stop();
  const hear = () => {
    if (box.started) lookAgain(box);
  };
  landingHeard.set(box, { hear, stop: watchLanding(hear) });
}

export function forget(box: ExitBox): void {
  landingHeard.get(box)?.stop();
  landingHeard.delete(box);
  const epoch = box.memory.epoch + 1;
  const scanId = box.memory.scanId + 1;
  clearTimers(box);
  box.refreshId += 1;
  box.started = false;
  box.memory = blankMemory();
  box.memory.epoch = epoch;
  box.memory.scanId = scanId;
  box.withhold = null;
  box.background = null;
  notify(box);
}

export function start(box: ExitBox): void {
  if (box.started) return;
  box.started = true;
  startScan(box);
  hearLanding(box);
}

export function focus(box: ExitBox): void {
  const screen = render(box);
  if (screen.kind === 'blank' && screen.retryOnFocus) startScan(box);
}
