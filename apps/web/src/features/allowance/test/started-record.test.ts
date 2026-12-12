import { generateKeyPairSigner, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { draftSetup, type DraftInput } from '../draft-setup';
import type { JournalEntry, JournalRead } from '../gate/journal';
import type { Persistence } from '../device/persistence';
import { markPresetJournaled, openPresetStore, type AllowancePresetRecord } from '../presets';
import { startedHere } from '../started-here';
import { fakeDeviceKeyStore } from './fake-idb';
import { addressOf } from './helpers';
import { memoryDatabase } from './memory';

/**
 * A preset counts only after a setup transaction is journaled. A journal
 * setup row counts on its own. A corrupt journal fails the scan.
 */

const SOL = { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n };

function persistence(): Persistence {
  return { persist: () => Promise.resolve(true), persisted: () => Promise.resolve(true) };
}

function deps() {
  return { store: fakeDeviceKeyStore(), persistence: persistence() };
}

async function input(overrides: Partial<DraftInput> = {}): Promise<DraftInput> {
  const main = await generateKeyPairSigner();
  const base: DraftInput = {
    userId: 'user-1',
    wallet: main.address,
    contacts: [],
    amounts: { sol: 1_000_000n, usdc: 1_000_000n, usdt: 1_000_000n },
    quote: 90,
    sol: SOL,
    discovery: { ok: true, accounts: [], nextAbsent: { n: 0, config: main.address } },
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  return { ...base, ...overrides, wallet: overrides.wallet ?? base.wallet };
}

function ours(config: Address, hasRoles: boolean) {
  return {
    kind: 'ours' as const,
    n: 0,
    config,
    view: {
      root: config,
      rentClaimer: config,
      nextRoleId: 1,
      roles: [],
      tailKinds: [],
      slot: 0n,
    },
    hasRoles,
    rentClaimer: config,
    data: new Uint8Array(),
  };
}

function setupEntry(config: Address): JournalEntry {
  return {
    userId: 'user-1',
    operation: 'setup',
    config,
    signature: 'sig-setup',
    signedWire: new Uint8Array([1]),
    lastValidBlockHeight: 10n,
    committedAtMs: 1,
  };
}

function preset(config: Address, journaled: boolean): AllowancePresetRecord {
  return {
    userId: 'user-1',
    n: 0,
    id: new Uint8Array(32).fill(4),
    config,
    device: addressOf(2),
    preset: {
      main: addressOf(1),
      device: addressOf(2),
      trade: { windowSlots: 1n, caps: [] },
      pay: null,
    },
    journaled,
  };
}

function install(factory: IDBFactory): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: factory,
  });
  return () => {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'indexedDB');
    else Object.defineProperty(globalThis, 'indexedDB', descriptor);
  };
}

async function draftAt(
  config: Address,
  started: DraftInput['started'],
  hasRoles: boolean,
  hasMoney: boolean,
) {
  const wallet = (await generateKeyPairSigner()).address;
  return draftSetup(
    await input({
      wallet,
      discovery: {
        ok: true,
        accounts: [ours(config, hasRoles)],
        nextAbsent: { n: 1, config: wallet },
      },
      occupancy: [{ config, hasMoney }],
      started,
    }),
    deps(),
  );
}

const empty = (): Promise<JournalRead> => Promise.resolve({ status: 'empty' });

describe('what counts as started here', () => {
  it('does not block on a setup that was reviewed and cancelled', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const config = addressOf(9);
      await (await openPresetStore(memory.factory)).put(preset(config, false));
      const started = await startedHere('user-1', empty);
      expect(started).toEqual([]);
      const drafted = await draftAt(config, started, false, true);
      expect(drafted.ok).toBe(true);
      if (!drafted.ok) return;
      expect(drafted.n).toBe(1);
    } finally {
      restore();
    }
  });

  it('blocks once the first setup transaction has been journaled', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const config = addressOf(9);
      await (await openPresetStore(memory.factory)).put(preset(config, false));
      await markPresetJournaled('user-1', config);
      const started = await startedHere('user-1', empty);
      expect(started).toEqual([config]);
      const drafted = await draftAt(config, started, false, true);
      expect(drafted).toEqual({ ok: false, code: 'allowance_exists' });
    } finally {
      restore();
    }
  });

  it('fails the scan when the journal is corrupt', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const config = addressOf(9);
      const store = await openPresetStore(memory.factory);
      await store.put(preset(config, false));
      expect(await store.get('user-1')).not.toBeNull();
      const started = await startedHere('user-1', () =>
        Promise.resolve({
          status: 'corrupt',
          entries: [setupEntry(config)],
          broken: ['sig-setup'],
        }),
      );
      expect(started).toBe('failed');
      const drafted = await draftAt(config, started, false, true);
      expect(drafted).toEqual({ ok: false, code: 'scan_failed' });
    } finally {
      restore();
    }
  });

  it('blocks on a config that is only in a journal setup row', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const config = addressOf(9);
      await openPresetStore(memory.factory);
      const started = await startedHere('user-1', () =>
        Promise.resolve({ status: 'ok', entries: [setupEntry(config)] }),
      );
      expect(started).toEqual([config]);
      const drafted = await draftAt(config, started, true, false);
      expect(drafted).toEqual({ ok: false, code: 'allowance_exists' });
    } finally {
      restore();
    }
  });
});
