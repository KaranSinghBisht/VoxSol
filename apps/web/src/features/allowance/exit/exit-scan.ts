import type { Address } from '@solana/kit';
import type { Discovery } from '@voxsol/allowance';
import type { AllowanceBalances } from '../balances';
import { sentOf, type JournalRead } from '../gate/journal';
import { journalAnswer } from '../gate/journal-wait';
import { spendLeft } from '../spend/left-lines';
import { roleFacts } from './exit-capabilities';
import type { ViewAccount } from './exit-view';
import { refreshDeviceNotices } from './float-home';
import { live, notify, track, trimPreferred, type DeviceLook, type ExitBox } from './exit-runtime';

/**
 * Recall and the journal are raced against the journal's own wait. A hung
 * IndexedDB must not hide accounts the chain already returned. A corrupt row
 * stays in the store. This screen does not follow it, so there is no
 * signature to dismiss. That dismiss stays unreachable.
 */
function applyJournal(box: ExitBox, read: JournalRead): void {
  if (read.status === 'empty') {
    box.memory.corrupt = false;
    box.memory.unfinished = [];
    box.memory.open = [];
    return;
  }
  box.memory.remembers = true;
  box.memory.corrupt = read.status === 'corrupt';
  box.memory.unfinished = read.entries.map((entry) => ({
    signature: entry.signature,
    operation: entry.operation,
    config: entry.config,
  }));
  box.memory.open = read.entries.map(sentOf);
}

/** The store only. The chain read of the balance is not inside this wait. */
async function storeLook(box: ExitBox): Promise<DeviceLook> {
  try {
    return await box.deps.deviceAddress();
  } catch {
    return { status: 'unreadable' };
  }
}

/** A failed store read is not "no key". The sentence waits until a ready scan shows no live role. */
function noteUnreadable(box: ExitBox): void {
  box.memory.keyUncertain = true;
  refreshDeviceNotices(box);
}

function applyLook(
  box: ExitBox,
  look: Awaited<ReturnType<typeof journalAnswer<DeviceLook>>>,
): Address | null {
  if (!look.ok || look.value.status === 'unreadable') {
    noteUnreadable(box);
    return null;
  }
  if (look.value.status === 'absent') {
    box.memory.deviceAddress = null;
    box.memory.floatLamports = null;
    return null;
  }
  box.memory.deviceAddress = look.value.address;
  return look.value.address;
}

async function floatLamports(box: ExitBox, address: Address): Promise<bigint | null> {
  try {
    return await box.deps.lamportsOf(address);
  } catch {
    return null;
  }
}

export async function remember(box: ExitBox, id: number, epoch: number): Promise<void> {
  const [recalled, rows, look, started] = await Promise.all([
    journalAnswer(() => box.deps.recall(), box.deps.delay),
    journalAnswer(() => box.deps.journal.get(box.deps.userId), box.deps.delay),
    journalAnswer(() => storeLook(box), box.deps.delay),
    journalAnswer(() => box.deps.startedConfigs(), box.deps.delay),
  ]);
  if (id !== box.memory.scanId || !live(box, epoch)) return;
  if (recalled.ok && recalled.value) box.memory.remembers = true;
  const address = applyLook(box, look);
  if (started.ok && started.value !== 'failed') box.memory.started = started.value;
  if (rows.ok) applyJournal(box, rows.value);
  box.afterJournal?.();
  notify(box);
  if (address === null) return;
  const lamports = await floatLamports(box, address);
  if (id !== box.memory.scanId || !live(box, epoch)) return;
  box.memory.floatLamports = lamports;
  notify(box);
}

async function loadBalances(
  box: ExitBox,
  configs: readonly Address[],
): Promise<Map<Address, AllowanceBalances | null>> {
  const map = new Map<Address, AllowanceBalances | null>();
  if (configs.length === 0) return map;
  await Promise.all(
    configs.map(async (config) => {
      try {
        const result = await box.deps.balances(config);
        map.set(config, result.ok ? result.balances : null);
      } catch {
        map.set(config, null);
      }
    }),
  );
  return map;
}

function toView(
  found: Discovery,
  balances: ReadonlyMap<Address, AllowanceBalances | null>,
): ViewAccount[] {
  if (!found.ok) return [];
  const rows: ViewAccount[] = [];
  for (const account of found.accounts) {
    if (account.kind === 'absent') continue;
    if (account.kind !== 'ours') {
      rows.push({ kind: account.kind, n: account.n, config: account.config });
      continue;
    }
    rows.push({
      kind: 'ours',
      n: account.n,
      config: account.config,
      hasRoles: account.hasRoles,
      balances: balances.get(account.config) ?? null,
      roles: roleFacts(account.view),
      left: spendLeft(account.view),
      slot: account.view.slot,
    });
  }
  return rows;
}

/**
 * True when this scan's accounts were written. False when a newer scan has
 * already started: the accounts on screen are then that older scan's, and a
 * tap must not treat them as its own.
 */
export async function discoverApply(box: ExitBox, id: number, epoch: number): Promise<boolean> {
  let found: Discovery;
  try {
    found = await box.deps.discover();
  } catch {
    found = { ok: false, problem: 'unavailable' };
  }
  if (id !== box.memory.scanId || !live(box, epoch)) return false;
  if (!found.ok) {
    box.memory.scan = 'failed';
    notify(box);
    return true;
  }
  const configs = found.accounts
    .filter((account) => account.kind === 'ours')
    .map((account) => account.config);
  const balances = await loadBalances(box, configs);
  if (id !== box.memory.scanId || !live(box, epoch)) return false;
  box.memory.accounts = toView(found, balances);
  box.memory.scan = 'ready';
  trimPreferred(box);
  refreshDeviceNotices(box);
  notify(box);
  return true;
}

export function startScan(box: ExitBox): void {
  box.memory.scanId += 1;
  const id = box.memory.scanId;
  const epoch = box.memory.epoch;
  track(box, 'memory', () => remember(box, id, epoch));
  track(box, 'scan', async () => {
    await discoverApply(box, id, epoch);
  });
}

/**
 * Something else changed the allowance, such as a payment by the AI. An exit
 * that is waiting for its own scan gets that one's answer first.
 */
export function lookAgain(box: ExitBox): void {
  if (box.awaited > 0) box.lookAfter = true;
  else startScan(box);
}

/** The discovery's answer. False when a newer scan took this one's place. */
export async function scanNow(box: ExitBox, epoch: number): Promise<boolean> {
  box.memory.scanId += 1;
  const id = box.memory.scanId;
  box.awaited += 1;
  try {
    const [, applied] = await Promise.all([
      remember(box, id, epoch),
      discoverApply(box, id, epoch),
    ]);
    return applied;
  } finally {
    box.awaited -= 1;
    lookNow(box, epoch);
  }
}

/** The look asked for while an exit was waiting. */
function lookNow(box: ExitBox, epoch: number): void {
  if (box.awaited > 0 || !box.lookAfter) return;
  box.lookAfter = false;
  if (live(box, epoch)) startScan(box);
}
