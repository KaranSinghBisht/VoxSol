import type { Address } from '@solana/kit';
import type { SigningFailure } from '@/features/signing/signing-failure';
import { sentOf, type JournalEntry, type JournalRead } from '../gate/journal';
import { journalAnswer } from '../gate/journal-wait';
import type { AllowancePermit } from '../gate/permit';
import { sameExit, type PermitSummary } from '../gate/summary';
import type { SubmitFailure } from './exit-sentences';
import { movesMoney } from './exit-refusal';
import { startScan } from './exit-scan';
import {
  begin,
  beginFollow,
  gated,
  onRefusal,
  preferStop,
  refresh,
  showChanged,
  unexpected,
} from './exit-flow';
import { idleFloat } from './device-guard';
import { bringFloatHome, replaceDeviceNotices } from './float-home';
import { feeShort } from './sheet-lines';
import type { ExitAsk, ExitStatus } from './exit-view';
import { clearStale, live, notify, track, type ExitBox } from './exit-runtime';

/**
 * Confirm signs the way the gate signs. The passkey is the first await.
 * `latest` only notes the device key. The float goes home, and the key is
 * deleted, after the stop is final.
 */

/** A role whose key is not this device's has nothing stored here to delete. */
function roleHeldHere(box: ExitBox, address: Address): boolean {
  const config = box.memory.config;
  if (config === null) return false;
  return box.memory.accounts.some((account) => {
    if (account.kind !== 'ours' || account.config !== config) return false;
    return account.roles.some((role) => role.authority === address);
  });
}

/**
 * Each Stop loads the device key again, and only for the journal's two
 * seconds. A load that does not answer is not "no key": the key may still
 * be on this phone, and the exit continues. Nothing is deleted here, and
 * only a role this browser actually holds is remembered for the sweep.
 */
function anyRole(box: ExitBox): boolean {
  return box.memory.accounts.some((account) => account.kind === 'ours' && account.roles.length > 0);
}

async function noteDevice(box: ExitBox, ask: ExitAsk): Promise<void> {
  if (ask !== 'stop' && ask !== 'both') return;
  const loaded = await journalAnswer(() => box.deps.deviceAddress(), box.deps.delay);
  if (!loaded.ok || loaded.value.status === 'unreadable') {
    box.memory.keyUncertain = true;
    return;
  }
  if (loaded.value.status !== 'found') return;
  if (!roleHeldHere(box, loaded.value.address)) {
    if (anyRole(box)) box.memory.keyNotOurs = true;
    return;
  }
  box.memory.keyNotOurs = false;
  box.memory.heldDevice = loaded.value.address;
}

function freshPermit(
  box: ExitBox,
  permit: AllowancePermit,
  again: Awaited<ReturnType<typeof gated>>,
): AllowancePermit | null {
  if (again === null) {
    box.withhold = { kind: 'unavailable' };
    return null;
  }
  if (!again.ok) {
    box.withhold = { kind: 'refused', code: again.code };
    return null;
  }
  if (!sameExit(again.permit.summary, permit.summary)) {
    box.withhold = { kind: 'changed', permit: again.permit };
    return null;
  }
  box.withhold = null;
  return again.permit;
}

async function handover(
  box: ExitBox,
  permit: AllowancePermit,
  ask: ExitAsk,
  epoch: number,
): Promise<AllowancePermit | null> {
  await noteDevice(box, ask);
  if (!live(box, epoch) || box.memory.config === null) return null;
  const again = await gated(box, box.memory.config, ask);
  if (!live(box, epoch)) return null;
  return freshPermit(box, permit, again);
}

function park(box: ExitBox, notices: ExitStatus[]): void {
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.refreshing = false;
  box.memory.held = false;
  box.memory.notices = notices;
  notify(box);
}

function reask(box: ExitBox, ask: ExitAsk): void {
  box.memory.phase = 'idle';
  box.memory.permit = null;
  const config = box.memory.config;
  notify(box);
  if (config === null) return;
  begin(box, config, ask);
}

async function onWithheld(box: ExitBox, ask: ExitAsk): Promise<void> {
  const reason = box.withhold;
  box.withhold = null;
  if (reason?.kind === 'changed') {
    showChanged(box, reason.permit);
    return;
  }
  if (reason?.kind === 'refused' && box.memory.config !== null) {
    await onRefusal(box, reason.code, ask, box.memory.config);
    return;
  }
  if (box.memory.config !== null) unexpected(box, ask, box.memory.config);
}

/** A dismissed passkey never started a delete, so it says nothing about the key. */
async function onSignFailure(
  box: ExitBox,
  failure: SigningFailure,
  ask: ExitAsk,
  epoch: number,
): Promise<void> {
  if (!live(box, epoch)) return;
  if (failure === 'withheld') {
    await onWithheld(box, ask);
    return;
  }
  if (failure === 'cancelled' || failure === 'timed_out') {
    reask(box, ask);
    return;
  }
  if (failure === 'mfa_failed') {
    box.memory.notices = [{ key: 'mfa' }];
    reask(box, ask);
    return;
  }
  if (failure === 'wallet_unavailable') {
    box.memory.notices = [{ key: 'signingFailure', failure }];
    reask(box, ask);
    return;
  }
  box.memory.phase = 'idle';
  box.memory.permit = null;
  box.memory.notices = [{ key: 'signingFailure', failure }];
  notify(box);
}

/** Token accounts the allowance closed. The main wallet's own closes are not these. */
function closesTokens(summary: PermitSummary): boolean {
  if (summary.operation === 'stop') return false;
  return summary.observed.accounts.some(
    (account) => (account.before?.token ?? null) !== null && account.after === null,
  );
}

function recorded(
  read: JournalRead,
  config: Address | null,
  blocked: ReadonlySet<string>,
): JournalEntry | undefined {
  if (read.status === 'empty' || config === null) return undefined;
  return read.entries.find((entry) => entry.config === config && !blocked.has(entry.signature));
}

async function followAlready(box: ExitBox, epoch: number): Promise<void> {
  const answer = await journalAnswer(() => box.deps.journal.get(box.deps.userId), box.deps.delay);
  if (!live(box, epoch)) return;
  const entry = answer.ok
    ? recorded(answer.value, box.memory.config, box.memory.blocked)
    : undefined;
  if (entry === undefined) {
    park(box, [{ key: 'submit', code: 'already_sent' }]);
    startScan(box);
    return;
  }
  box.memory.notices = [{ key: 'submit', code: 'already_sent' }];
  beginFollow(box, sentOf(entry), epoch);
}

function onSubmitFailure(
  box: ExitBox,
  code: Exclude<SubmitFailure, 'already_sent'>,
  ask: ExitAsk,
): void {
  if (code === 'stale') {
    box.memory.notices = [{ key: 'tookAWhile' }];
    reask(box, ask);
    return;
  }
  if (code !== 'journal_failed' && movesMoney(ask)) preferStop(box, box.memory.config);
  park(box, [{ key: 'submit', code }]);
}

async function sendSigned(
  box: ExitBox,
  signed: { readonly permit: AllowancePermit; readonly bytes: Uint8Array },
  ask: ExitAsk,
  epoch: number,
): Promise<void> {
  box.memory.closing = closesTokens(signed.permit.summary);
  box.memory.phase = 'sending';
  notify(box);
  try {
    const submitted = await box.deps.submit(signed.permit, signed.bytes);
    if (!live(box, epoch)) return;
    if (!submitted.ok) {
      if (submitted.code === 'already_sent') {
        await followAlready(box, epoch);
        return;
      }
      onSubmitFailure(box, submitted.code, ask);
      return;
    }
    beginFollow(box, submitted.sent, epoch);
  } catch {
    if (live(box, epoch)) unexpected(box, ask, signed.permit.summary.config);
  }
}

async function signAndSend(
  box: ExitBox,
  permit: AllowancePermit,
  ask: ExitAsk,
  epoch: number,
): Promise<void> {
  try {
    const signed = await box.deps.sign(permit, () => handover(box, permit, ask, epoch));
    if (!live(box, epoch)) return;
    if (!signed.ok) {
      await onSignFailure(box, signed.failure, ask, epoch);
      return;
    }
    await sendSigned(box, signed.value, ask, epoch);
  } catch {
    if (live(box, epoch)) unexpected(box, ask, permit.summary.config);
  }
}

/** The tap. Nothing is awaited before `sign`, so the passkey still has the gesture. */
export function confirm(box: ExitBox): void {
  const permit = box.memory.permit;
  const ask = box.memory.ask;
  if (box.memory.phase !== 'ready' || permit === null || ask === null) return;
  if (box.memory.held) return;
  if (feeShort(permit.summary)) return;
  if (box.deps.now() >= permit.summary.staleAtMs) {
    clearStale(box);
    const epoch = box.memory.epoch;
    track(box, 'refresh', () => refresh(box, epoch));
    return;
  }
  box.memory.phase = 'signing';
  clearStale(box);
  const epoch = box.memory.epoch;
  notify(box);
  track(box, 'sign', () => signAndSend(box, permit, ask, epoch));
}

function deviceBusy(box: ExitBox): boolean {
  return box.memory.sweeping || box.memory.phase === 'signing' || box.memory.phase === 'sending';
}

/** Tries the device-key delete again, sweeping first when the float is still there. */
export function removeKey(box: ExitBox): void {
  if (!box.memory.keyLeft && !box.memory.keyUncertain) return;
  if (deviceBusy(box)) return;
  const epoch = box.memory.epoch;
  track(box, 'delete', () => retryDevice(box, epoch));
}

/** One button brings fee money home: after a sweep that did not land, or a setup that stopped before the AI could use it. */
export function bringFloat(box: ExitBox): void {
  if (box.memory.floatNotice === null && idleFloat(box) === null) return;
  if (deviceBusy(box)) return;
  const epoch = box.memory.epoch;
  track(box, 'delete', async () => {
    await retryDevice(box, epoch);
    // The key goes only once its money is home.
    if (!live(box, epoch) || box.memory.deviceAddress !== null) return;
    box.memory.notices = [...box.memory.notices, { key: 'doneHome' }];
    notify(box);
  });
}

async function retryDevice(box: ExitBox, epoch: number): Promise<void> {
  // The stop's failed load stays uncertain until the person asks again.
  box.memory.keyUncertain = false;
  await bringFloatHome(box, epoch, true);
  if (!live(box, epoch)) return;
  replaceDeviceNotices(box);
  notify(box);
}
