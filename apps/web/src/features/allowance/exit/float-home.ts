import type { Address } from '@solana/kit';
import type { FollowResult } from '../gate/follow';
import { journalAnswer } from '../gate/journal-wait';
import { SWEEP_FEE } from '../gate/sweep-check';
import type { SentAllowance } from '../gate/types';
import { floatMayLeave, keyRemainIsNews, mayHoldKey } from './device-guard';
import { scanNow } from './exit-scan';
import { live, type ExitBox } from './exit-runtime';
import type { ExitStatus } from './exit-view';
import { solAmount } from './sheet-lines';

const SWEEP_POLLS = 40;

type DeviceNow = Address | 'skip' | 'gone' | 'none';
type SweepEnd = 'final' | 'stayed' | 'unknown' | 'dead';
type SweepMiss = 'landed_failed' | 'never' | 'unconfirmable';

function stayed(box: ExitBox, lamports: bigint | null): void {
  box.memory.sweepUnknown = false;
  box.memory.floatNotice = { amount: lamports === null ? null : solAmount(lamports) };
}

/** A sweep was sent and has not settled. The money is not known to have stayed. */
export function markSweepUnknown(box: ExitBox): void {
  box.memory.floatNotice = null;
  box.memory.sweepUnknown = true;
}

function clearDevice(box: ExitBox): void {
  box.memory.keyLeft = false;
  box.memory.keyUncertain = false;
  box.memory.heldDevice = null;
  box.memory.keyNotOurs = false;
  box.memory.floatNotice = null;
  box.memory.sweepUnknown = false;
}

function knownDevice(box: ExitBox): Address | null {
  return box.memory.heldDevice ?? box.memory.deviceAddress;
}

/** Notices for a key that is still on this phone, or fee money that did not come home. */
export function deviceNotices(box: ExitBox): ExitStatus[] {
  const notices: ExitStatus[] = [];
  // A new setup can hold the key while a failed delete's mark is still set.
  if (box.memory.keyLeft && !mayHoldKey(box, knownDevice(box))) {
    notices.push({ key: 'keyNotRemoved' });
  }
  if (box.memory.keyUncertain && keyRemainIsNews(box, knownDevice(box))) {
    notices.push({ key: 'keyMayRemain' });
  }
  // Hidden while the last scan still shows a live role, or an account we cannot read.
  if (box.memory.floatNotice !== null && !mayHoldKey(box, knownDevice(box))) {
    notices.push({ key: 'floatStayed', amount: box.memory.floatNotice.amount });
  }
  if (box.memory.sweepUnknown) notices.push({ key: 'sweepUnknown' });
  return notices;
}

/** Puts the device notices back once a scan can say whether a role still holds the key. */
export function refreshDeviceNotices(box: ExitBox): void {
  if (box.memory.phase !== 'idle' && box.memory.phase !== 'paused') return;
  replaceDeviceNotices(box);
}

async function dropKey(box: ExitBox, epoch: number): Promise<void> {
  const answer = await journalAnswer(() => {
    try {
      return box.deps.deleteKey().then(
        () => true,
        () => false,
      );
    } catch {
      return Promise.resolve(false);
    }
  }, box.deps.delay);
  if (!live(box, epoch)) return;
  if (answer.ok && answer.value) {
    clearDevice(box);
    return;
  }
  box.memory.keyLeft = true;
}

async function readDevice(box: ExitBox, epoch: number): Promise<DeviceNow> {
  const loaded = await journalAnswer(() => box.deps.deviceAddress(), box.deps.delay);
  if (!live(box, epoch)) return 'none';
  if (!loaded.ok || loaded.value.status === 'unreadable') {
    box.memory.keyUncertain = true;
    return 'skip';
  }
  if (loaded.value.status === 'absent') return 'gone';
  box.memory.keyUncertain = false;
  box.memory.heldDevice = loaded.value.address;
  return loaded.value.address;
}

/**
 * The address captured while the role still existed. A failed load stays
 * uncertain until a tap clears it and asks again. An automatic pass does not
 * treat that failure as a key it may sweep.
 */
async function deviceNow(box: ExitBox, epoch: number, again: boolean): Promise<DeviceNow> {
  if (box.memory.heldDevice !== null) return box.memory.heldDevice;
  if (box.memory.keyNotOurs) return 'none';
  if (box.memory.keyUncertain) return 'skip';
  if (!again) return 'none';
  return readDevice(box, epoch);
}

async function untilSettled(
  box: ExitBox,
  sent: SentAllowance,
  epoch: number,
): Promise<FollowResult['verdict'] | null> {
  let look = await box.deps.follow(sent);
  for (let polls = 0; look.verdict === 'undecided' && look.pollAfterMs !== null; polls += 1) {
    if (polls >= SWEEP_POLLS) return look.verdict;
    await box.deps.delay(look.pollAfterMs);
    if (!live(box, epoch)) return null;
    look = await box.deps.follow(sent);
  }
  return look.verdict;
}

/** The exit's allowance, or the one on screen when the retry did not begin an exit. */
function sweepConfig(box: ExitBox): Address | null {
  if (box.memory.config !== null) return box.memory.config;
  for (const account of box.memory.accounts) {
    if (account.kind === 'ours') return account.config;
  }
  return null;
}

async function readLamports(
  box: ExitBox,
  device: Address,
  minSlot?: bigint,
): Promise<bigint | null> {
  try {
    return await box.deps.lamportsOf(device, minSlot);
  } catch {
    return null;
  }
}

/** The stop's slot, or a fresh finalized slot when a reload did not keep one. */
async function zeroPin(box: ExitBox): Promise<bigint | null> {
  if (box.memory.stopSlot !== null) return box.memory.stopSlot;
  try {
    return await box.deps.finalizedSlot();
  } catch {
    return null;
  }
}

/**
 * A positive balance is what to sweep, with no slot pin. The judge already
 * requires the key to end at zero. Zero is believed only from a read at or
 * after the pin. No pin, a throw, or an older answer keeps the key.
 */
async function sweepLamports(box: ExitBox, device: Address): Promise<bigint | null> {
  const read = await readLamports(box, device);
  if (read === null || read !== 0n) return read;
  const pin = await zeroPin(box);
  if (pin === null) return null;
  const pinned = await readLamports(box, device, pin);
  return pinned === 0n ? 0n : null;
}

function endOf(verdict: FollowResult['verdict'] | null, epochLive: boolean): SweepEnd {
  if (!epochLive || verdict === null) return 'dead';
  if (verdict === 'final') return 'final';
  if (verdict === 'landed_failed' || verdict === 'never') return 'stayed';
  return 'unknown';
}

async function sendSweep(
  box: ExitBox,
  epoch: number,
  config: Address,
  device: Address,
  lamports: bigint,
): Promise<SweepEnd> {
  let sentOut = false;
  try {
    const gated = await box.deps.gateSweep(config, device, lamports);
    if (!live(box, epoch)) return 'dead';
    if (!gated.ok) return 'stayed';
    const signed = await box.deps.signSweep(gated.permit);
    if (!live(box, epoch)) return 'dead';
    if (!signed.ok) return 'stayed';
    const submitted = await box.deps.submit(signed.value.permit, signed.value.bytes);
    if (!live(box, epoch)) return 'dead';
    if (!submitted.ok) return 'stayed';
    sentOut = true;
    const verdict = await untilSettled(box, submitted.sent, epoch);
    return endOf(verdict, live(box, epoch));
  } catch {
    // A throw after the sweep went out cannot say the money stayed.
    return sentOut ? 'unknown' : 'stayed';
  }
}

/** Some other role, or an account we cannot read, still explains the not-our-key mark. */
function otherRoleRemains(box: ExitBox): boolean {
  const device = box.memory.heldDevice ?? box.memory.deviceAddress;
  return box.memory.accounts.some((account) => {
    if (account.kind === 'unreadable') return true;
    if (account.kind !== 'ours') return false;
    if (device === null) return account.roles.length > 0;
    return account.roles.some((role) => role.authority !== device);
  });
}

function clearStaleKeyNotOurs(box: ExitBox): void {
  if (!box.memory.keyNotOurs || otherRoleRemains(box)) return;
  box.memory.keyNotOurs = false;
}

/** The guard refused. The sheet promised this money comes back, so the button can. */
async function noteRefused(box: ExitBox, epoch: number, device: Address): Promise<void> {
  const lamports = await readLamports(box, device);
  if (!live(box, epoch)) return;
  // Zero means the float came home. A failed read still says it stayed, with no amount.
  if (lamports === 0n) {
    box.memory.floatNotice = null;
    box.memory.sweepUnknown = false;
    return;
  }
  stayed(box, lamports);
}

async function sweepHome(box: ExitBox, epoch: number, again: boolean): Promise<void> {
  const device = await deviceNow(box, epoch, again);
  if (!live(box, epoch) || device === 'skip' || device === 'none') return;
  if (device === 'gone') {
    clearDevice(box);
    return;
  }
  if (!floatMayLeave(box, device)) {
    await noteRefused(box, epoch, device);
    return;
  }
  const lamports = await sweepLamports(box, device);
  if (!live(box, epoch)) return;
  if (lamports === 0n) {
    await dropKey(box, epoch);
    return;
  }
  const config = sweepConfig(box);
  if (lamports === null || lamports <= SWEEP_FEE || config === null) {
    stayed(box, lamports);
    return;
  }
  const end = await sendSweep(box, epoch, config, device, lamports);
  if (!live(box, epoch) || end === 'dead') return;
  if (end === 'unknown') {
    markSweepUnknown(box);
    return;
  }
  if (end !== 'final') {
    stayed(box, lamports);
    return;
  }
  box.memory.floatNotice = null;
  box.memory.sweepUnknown = false;
  await dropKey(box, epoch);
}

/** Puts the device notices back from memory, and leaves every other sentence alone. */
export function replaceDeviceNotices(box: ExitBox): void {
  const kept = box.memory.notices.filter(
    (status) =>
      status.key !== 'keyNotRemoved' &&
      status.key !== 'keyMayRemain' &&
      status.key !== 'floatStayed' &&
      status.key !== 'sweepUnknown',
  );
  box.memory.notices = [...kept, ...deviceNotices(box)];
}

/**
 * After a stop is final, or a person taps: send the fee float home, then delete the key.
 * A tap scans first and sweeps only when that scan's own result was applied and it was ready.
 * A newer scan leaves the previous accounts in place, and those must not be swept.
 * The sweeping flag is what refuses a second tap while one sweep is in flight.
 */
export async function bringFloatHome(box: ExitBox, epoch: number, again: boolean): Promise<void> {
  box.memory.sweeping = true;
  try {
    if (again) {
      const applied = await scanNow(box, epoch);
      if (!live(box, epoch)) return;
      if (!applied) return;
      if (box.memory.scan === 'ready') clearStaleKeyNotOurs(box);
    }
    await sweepHome(box, epoch, again);
  } finally {
    if (live(box, epoch)) box.memory.sweeping = false;
  }
}

async function deviceLamports(box: ExitBox): Promise<bigint | null> {
  const known = knownDevice(box);
  let address = known;
  if (address === null) {
    try {
      const look = await box.deps.deviceAddress();
      address = look.status === 'found' ? look.address : null;
    } catch {
      address = null;
    }
  }
  if (address === null) return null;
  try {
    return await box.deps.lamportsOf(address);
  } catch {
    return null;
  }
}

/**
 * A resumed sweep that failed. The money is still on the key when the
 * chain says the sweep failed or never landed. An unsettled sweep does not
 * use that sentence.
 */
export async function sweepMissed(box: ExitBox, epoch: number, verdict: SweepMiss): Promise<void> {
  if (!live(box, epoch)) return;
  if (verdict === 'unconfirmable') {
    markSweepUnknown(box);
    return;
  }
  const lamports = await deviceLamports(box);
  if (!live(box, epoch)) return;
  stayed(box, lamports);
}
