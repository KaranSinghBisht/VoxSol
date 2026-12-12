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
import { markPresetJournaled, openPresetStore, type AllowancePresetRecord } from '../presets';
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

async function signedSetup(now: () => number) {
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
  return { deps, signed: signed.value, config: plan.config };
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

function preset(config: Address): AllowancePresetRecord {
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
    journaled: false,
  };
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
      expect(marked).toBe(false);
      const row = await (await openPresetStore(memory.factory)).get('user-1');
      expect(row?.config).toBe(stored);
      expect(row?.journaled).not.toBe(true);
    } finally {
      restore();
    }
  });
});
