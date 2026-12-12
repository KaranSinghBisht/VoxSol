import { generateKeyPairSigner, lamports, type Address, type KeyPairSigner } from '@solana/kit';
import {
  createSvm,
  DOLLAR,
  fundAta,
  setAllMints,
  SOL,
  USDC,
  USDT,
} from '@voxsol/allowance/testing';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { signAllowance } from '@/features/signing/sign-allowance';
import type { SigningDeps } from '@/features/signing/sign-steps';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import type { Persistence } from '../device/persistence';
import { draftSetup, type DraftInput } from '../draft-setup';
import { JOURNAL_WAIT_MS, SEND_WITHIN_MS } from '../gate/constants';
import { allowanceJournal } from '../gate/journal';
import { gateSetupStep, type SetupDeps } from '../gate/setup';
import { submitAllowance } from '../gate/submit';
import {
  markPresetJournaled,
  openPresetStore,
  type AllowancePresetRecord,
  type PresetMark,
} from '../presets';
import { createLiteChain, createLiteObserve } from './litesvm-chain';
import { fakeDeviceKeyStore } from './fake-idb';
import { addressOf } from './helpers';
import { memoryDatabase, memoryLocks } from './memory';

const NOW = 5_000;
const HANG = (): Promise<void> => new Promise(() => undefined);
const SOL_FEED = { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n };

function persistence(): Persistence {
  return { persist: () => Promise.resolve(true), persisted: () => Promise.resolve(true) };
}

function signing(main: KeyPairSigner): SigningDeps {
  return {
    signer: {
      wallet: main.address,
      mfaEnrolled: true,
      promptMfa: () => Promise.resolve(),
      cancelMfa: () => undefined,
      signMessage: () => Promise.resolve(new Uint8Array()),
      signTransaction: (bytes) => signLikePrivy(bytes, main.keyPair, main.address),
    },
    supported: true,
    now: () => NOW,
  };
}

async function funded() {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(2n * SOL));
  await fundAta(svm, main.address, USDC, 10n * DOLLAR);
  await fundAta(svm, main.address, USDT, 10n * DOLLAR);
  return { svm, main };
}

function depsOf(svm: LiteSVM, now: () => number, device: Address): SetupDeps {
  const chain = createLiteChain(svm);
  return {
    chain,
    observe: createLiteObserve(svm),
    now,
    journal: allowanceJournal(() => memoryDatabase().factory),
    locks: memoryLocks(),
    userId: 'user-1',
    pin: () => Promise.resolve({ ok: true, slot: svm.getClock().slot }),
    delay: HANG,
    deviceAddress: () => Promise.resolve(device),
  };
}

async function openedSetup(now: () => number) {
  const { svm, main } = await funded();
  const input: DraftInput = {
    userId: 'user-1',
    wallet: main.address,
    contacts: [],
    amounts: { sol: 1_000_000n, usdc: 1_000_000n, usdt: 1_000_000n },
    quote: 90,
    sol: SOL_FEED,
    discovery: { ok: true, accounts: [], nextAbsent: { n: 0, config: main.address } },
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  const plan = await draftSetup(input, { store: fakeDeviceKeyStore(), persistence: persistence() });
  expect(plan.ok).toBe(true);
  if (!plan.ok) throw new Error(plan.code);
  const deps = depsOf(svm, now, plan.input.device);
  return { main, plan, deps };
}

async function signPlan(opened: Awaited<ReturnType<typeof openedSetup>>) {
  const { main, plan, deps } = opened;
  const gated = await gateSetupStep(
    () =>
      Promise.resolve({
        session: main.address,
        input: plan.input,
        config: plan.config,
        previousConfig: null,
        n: plan.n,
      }),
    0,
    deps,
  );
  expect(gated.ok).toBe(true);
  if (!gated.ok) throw new Error(gated.code);
  const signed = await signAllowance(signing(main), gated.permit, () =>
    Promise.resolve(gated.permit),
  );
  expect(signed.ok).toBe(true);
  if (!signed.ok) throw new Error(signed.failure);
  return signed.value;
}

async function signedSetup(now: () => number) {
  const opened = await openedSetup(now);
  return { deps: opened.deps, signed: await signPlan(opened), config: opened.plan.config };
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

function preset(config: Address, journaled = false): AllowancePresetRecord {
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

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('the setup mark inside the send window', () => {
  it('sends a setup at the window and refuses one millisecond later', async () => {
    const limit = SEND_WITHIN_MS - 2 * JOURNAL_WAIT_MS;
    let now = NOW;
    const edge = await signedSetup(() => now);
    now = NOW + limit;
    let sends = 0;
    const taken = await submitAllowance({
      permit: edge.signed.permit,
      signed: edge.signed.bytes,
      userId: 'user-1',
      chain: {
        ...edge.deps.chain,
        sendTransaction: (encoded: string) => {
          sends += 1;
          return edge.deps.chain.sendTransaction(encoded);
        },
      },
      journal: edge.deps.journal,
      delay: HANG,
      markStarted: () => Promise.resolve(true),
    });
    expect(taken.ok).toBe(true);
    expect(sends).toBe(1);

    now = NOW;
    const late = await signedSetup(() => now);
    now = NOW + limit + 1;
    let lateSends = 0;
    const refused = await submitAllowance({
      permit: late.signed.permit,
      signed: late.signed.bytes,
      userId: 'user-1',
      chain: {
        ...late.deps.chain,
        sendTransaction: (encoded: string) => {
          lateSends += 1;
          return late.deps.chain.sendTransaction(encoded);
        },
      },
      journal: late.deps.journal,
      delay: HANG,
      markStarted: () => Promise.resolve(true),
    });
    expect(refused).toEqual({ ok: false, code: 'stale' });
    expect(lateSends).toBe(0);
  });

  it('sends nothing when the stored preset is for another config, and leaves no row', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const stored = addressOf(11);
      await (await openPresetStore(memory.factory)).put(preset(stored));
      const now = () => NOW;
      const setup = await signedSetup(now);
      let sends = 0;
      const sent = await submitAllowance({
        permit: setup.signed.permit,
        signed: setup.signed.bytes,
        userId: 'user-1',
        chain: {
          ...setup.deps.chain,
          sendTransaction: (encoded: string) => {
            sends += 1;
            return setup.deps.chain.sendTransaction(encoded);
          },
        },
        journal: setup.deps.journal,
        delay: HANG,
      });
      expect(sent).toEqual({ ok: false, code: 'journal_failed' });
      expect(sends).toBe(0);
      expect((await setup.deps.journal.get('user-1')).status).toBe('empty');
      const row = await (await openPresetStore(memory.factory)).get('user-1');
      expect(row?.config).toBe(stored);
      expect(row?.journaled).not.toBe(true);
    } finally {
      restore();
    }
  });

  it('refuses to mark a preset stored for another config', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const stored = addressOf(11);
      await (await openPresetStore(memory.factory)).put(preset(stored));
      const marked = await markPresetJournaled('user-1', addressOf(12));
      expect(marked).toBe('missed');
      const row = await (await openPresetStore(memory.factory)).get('user-1');
      expect(row?.config).toBe(stored);
      expect(row?.journaled).not.toBe(true);
    } finally {
      restore();
    }
  });

  it('takes back a mark that lands after nothing was sent, and leaves an earlier mark', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const fresh = await signedSetup(() => NOW);
      await (await openPresetStore(memory.factory)).put(preset(fresh.config));
      let freshWaits = 0;
      let releaseFresh: () => void = () => undefined;
      const freshGate = new Promise<void>((resolve) => {
        releaseFresh = resolve;
      });
      let freshMark: Promise<PresetMark> = Promise.resolve('missed');
      let freshSends = 0;
      const freshSent = await submitAllowance({
        permit: fresh.signed.permit,
        signed: fresh.signed.bytes,
        userId: 'user-1',
        chain: {
          ...fresh.deps.chain,
          sendTransaction: (encoded: string) => {
            freshSends += 1;
            return fresh.deps.chain.sendTransaction(encoded);
          },
        },
        journal: fresh.deps.journal,
        delay: () => {
          freshWaits += 1;
          return freshWaits === 2 ? Promise.resolve() : HANG();
        },
        markStarted: (userId, config) => {
          freshMark = freshGate.then(() => markPresetJournaled(userId, config));
          return freshMark;
        },
      });
      expect(freshSent).toEqual({ ok: false, code: 'journal_failed' });
      expect(freshSends).toBe(0);
      releaseFresh();
      await freshMark;
      await flush();
      const freshRow = await (await openPresetStore(memory.factory)).get('user-1');
      expect(freshRow?.config).toBe(fresh.config);
      expect(freshRow?.journaled).not.toBe(true);

      const earlier = await signedSetup(() => NOW);
      await (await openPresetStore(memory.factory)).put(preset(earlier.config, true));
      let earlierWaits = 0;
      let releaseEarlier: () => void = () => undefined;
      const earlierGate = new Promise<void>((resolve) => {
        releaseEarlier = resolve;
      });
      let earlierMark: Promise<PresetMark> = Promise.resolve('already');
      let earlierSends = 0;
      const earlierSent = await submitAllowance({
        permit: earlier.signed.permit,
        signed: earlier.signed.bytes,
        userId: 'user-1',
        chain: {
          ...earlier.deps.chain,
          sendTransaction: (encoded: string) => {
            earlierSends += 1;
            return earlier.deps.chain.sendTransaction(encoded);
          },
        },
        journal: earlier.deps.journal,
        delay: () => {
          earlierWaits += 1;
          return earlierWaits === 1 ? HANG() : Promise.resolve();
        },
        markStarted: (userId, config) => {
          earlierMark = earlierGate.then(() => markPresetJournaled(userId, config));
          return earlierMark;
        },
      });
      expect(earlierSent).toEqual({ ok: false, code: 'journal_failed' });
      expect(earlierSends).toBe(0);
      releaseEarlier();
      await earlierMark;
      await flush();
      const earlierRow = await (await openPresetStore(memory.factory)).get('user-1');
      expect(earlierRow?.config).toBe(earlier.config);
      expect(earlierRow?.journaled).toBe(true);
    } finally {
      restore();
    }
  });

  it('keeps the mark when a retry sends while the first undo is still waiting', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const opened = await openedSetup(() => NOW);
      const firstSigned = await signPlan(opened);
      const retrySigned = await signPlan(opened);
      await (await openPresetStore(memory.factory)).put(preset(opened.plan.config));
      let releaseMarkWait: () => void = () => undefined;
      const markWait = new Promise<void>((resolve) => {
        releaseMarkWait = resolve;
      });
      let releaseUndo: () => void = () => undefined;
      const undoHold = new Promise<void>((resolve) => {
        releaseUndo = resolve;
      });
      let markLanded: () => void = () => undefined;
      const landed = new Promise<void>((resolve) => {
        markLanded = resolve;
      });
      let waits = 0;
      let firstSends = 0;
      const firstSent = submitAllowance({
        permit: firstSigned.permit,
        signed: firstSigned.bytes,
        userId: 'user-1',
        chain: {
          ...opened.deps.chain,
          sendTransaction: (encoded: string) => {
            firstSends += 1;
            return opened.deps.chain.sendTransaction(encoded);
          },
        },
        journal: opened.deps.journal,
        delay: () => {
          waits += 1;
          if (waits === 2) return markWait;
          return HANG();
        },
        markStarted: (userId, config) =>
          markPresetJournaled(userId, config).then((mark) => {
            markLanded();
            return undoHold.then(() => mark);
          }),
      });
      await landed;
      releaseMarkWait();
      expect(await firstSent).toEqual({ ok: false, code: 'journal_failed' });
      expect(firstSends).toBe(0);
      expect((await opened.deps.journal.get('user-1')).status).toBe('empty');

      let retryMark: PresetMark = 'missed';
      let retrySends = 0;
      const retrySent = await submitAllowance({
        permit: retrySigned.permit,
        signed: retrySigned.bytes,
        userId: 'user-1',
        chain: {
          ...opened.deps.chain,
          sendTransaction: (encoded: string) => {
            retrySends += 1;
            return opened.deps.chain.sendTransaction(encoded);
          },
        },
        journal: opened.deps.journal,
        delay: HANG,
        markStarted: (userId, config) =>
          markPresetJournaled(userId, config).then((mark) => {
            retryMark = mark;
            return mark;
          }),
      });
      expect(retryMark).toBe('already');
      expect(retrySent.ok).toBe(true);
      expect(retrySends).toBe(1);
      const during = await (await openPresetStore(memory.factory)).get('user-1');
      expect(during?.journaled).toBe(true);

      releaseUndo();
      await flush();
      const held = await (await openPresetStore(memory.factory)).get('user-1');
      expect(held?.config).toBe(opened.plan.config);
      expect(held?.journaled).toBe(true);
      const open = await opened.deps.journal.get('user-1');
      if (open.status === 'ok') {
        for (const entry of open.entries) {
          if (entry.operation === 'setup') await opened.deps.journal.remove(entry.signature);
        }
      }
      await flush();
      const settled = await (await openPresetStore(memory.factory)).get('user-1');
      expect(settled?.journaled).toBe(true);
      expect((await opened.deps.journal.get('user-1')).status).toBe('empty');
    } finally {
      restore();
    }
  });

  it('keeps a late mark when the journal cannot be read', async () => {
    const memory = memoryDatabase();
    const restore = install(memory.factory);
    try {
      const fresh = await signedSetup(() => NOW);
      await (await openPresetStore(memory.factory)).put(preset(fresh.config));
      let waits = 0;
      let releaseMark: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        releaseMark = resolve;
      });
      let marking: Promise<PresetMark> = Promise.resolve('missed');
      const journal = fresh.deps.journal;
      const sent = await submitAllowance({
        permit: fresh.signed.permit,
        signed: fresh.signed.bytes,
        userId: 'user-1',
        chain: fresh.deps.chain,
        journal: {
          get: () => Promise.reject(new Error('idb')),
          put: (entry) => journal.put(entry),
          remove: (signature) => journal.remove(signature),
        },
        delay: () => {
          waits += 1;
          return waits === 2 ? Promise.resolve() : HANG();
        },
        markStarted: (userId, config) => {
          marking = gate.then(() => markPresetJournaled(userId, config));
          return marking;
        },
      });
      expect(sent).toEqual({ ok: false, code: 'journal_failed' });
      releaseMark();
      await marking;
      await flush();
      const held = await (await openPresetStore(memory.factory)).get('user-1');
      expect(held?.config).toBe(fresh.config);
      expect(held?.journaled).toBe(true);
    } finally {
      restore();
    }
  });
});
