import type { Address } from '@solana/kit';
import type { AllowanceBalances } from '../balances';
import type { Discovery } from '../discover';
import { sentOf, type JournalRead } from '../gate/journal';
import { journalAnswer } from '../gate/journal-wait';
import { spendLeft } from '../spend/left-lines';
import { roleFacts } from './exit-capabilities';
import type { ViewAccount } from './exit-view';
import { live, notify, track, trimPreferred, type ExitBox } from './exit-runtime';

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

async function readDevice(
  box: ExitBox,
): Promise<{ address: Address | null; lamports: bigint | null }> {
  let address: Address | null;
  try {
    address = await box.deps.deviceAddress();
  } catch {
    return { address: null, lamports: null };
  }
  if (address === null) return { address: null, lamports: null };
  try {
    return { address, lamports: await box.deps.lamportsOf(address) };
  } catch {
    return { address, lamports: null };
  }
}

export async function remember(box: ExitBox, id: number, epoch: number): Promise<void> {
  const [recalled, rows, device] = await Promise.all([
    journalAnswer(() => box.deps.recall(), box.deps.delay),
    journalAnswer(() => box.deps.journal.get(box.deps.userId), box.deps.delay),
    journalAnswer(() => readDevice(box), box.deps.delay),
  ]);
  if (id !== box.memory.scanId || !live(box, epoch)) return;
  if (recalled.ok && recalled.value) box.memory.remembers = true;
  if (device.ok) {
    box.memory.deviceAddress = device.value.address;
    box.memory.floatLamports = device.value.lamports;
  }
  if (rows.ok) applyJournal(box, rows.value);
  box.afterJournal?.();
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

export async function discoverApply(box: ExitBox, id: number, epoch: number): Promise<void> {
  let found: Discovery;
  try {
    found = await box.deps.discover();
  } catch {
    found = { ok: false, problem: 'unavailable' };
  }
  if (id !== box.memory.scanId || !live(box, epoch)) return;
  if (!found.ok) {
    box.memory.scan = 'failed';
    notify(box);
    return;
  }
  const configs = found.accounts
    .filter((account) => account.kind === 'ours')
    .map((account) => account.config);
  const balances = await loadBalances(box, configs);
  if (id !== box.memory.scanId || !live(box, epoch)) return;
  box.memory.accounts = toView(found, balances);
  box.memory.scan = 'ready';
  trimPreferred(box);
  notify(box);
}

export function startScan(box: ExitBox): void {
  box.memory.scanId += 1;
  const id = box.memory.scanId;
  const epoch = box.memory.epoch;
  track(box, 'memory', () => remember(box, id, epoch));
  track(box, 'scan', () => discoverApply(box, id, epoch));
}

export async function scanNow(box: ExitBox, epoch: number): Promise<void> {
  box.memory.scanId += 1;
  const id = box.memory.scanId;
  await Promise.all([remember(box, id, epoch), discoverApply(box, id, epoch)]);
}
