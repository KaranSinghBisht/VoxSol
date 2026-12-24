import { generateKeyPairSigner, lamports, type Address, type KeyPairSigner } from '@solana/kit';
import { getTokenSize } from '@solana-program/token';
import { matchesPreset, readAllowance } from '@voxsol/allowance';
import {
  createSvm,
  DOLLAR,
  fundAta,
  setAllMints,
  SOL,
  USDC,
  USDT,
} from '@voxsol/allowance/testing';
import type { ObservationRpc } from '@voxsol/solana/observe';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { signAllowance } from '@/features/signing/sign-allowance';
import type { SigningDeps } from '@/features/signing/sign-steps';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import type { BookEntry } from '@/features/contacts/verify-book';
import { fieldsFor } from '../setup/amounts';
import { knownRents } from '../setup/chain-reads';
import { configBytesOf } from '../setup/config-bytes';
import { draftSetup, type DraftInput } from '../draft-setup';
import { changedKeys, figuresFromPermit } from '../setup/figures';
import { plannedFigures } from '../setup/planned-figures';
import { solRoom } from '../setup/reserve';
import { loadPermit } from '../setup/run-actions';
import { emptyRefs, emptyRun } from '../setup/run-state';
import { sendSetup } from '../setup/send';
import type { SetupEvent, SetupNote } from '../setup/model';
import type { Drafted } from '../setup/arm';
import { sizeAllowance } from '../sizing';
import type { Persistence } from '../device/persistence';
import { gateSetupStep, type SetupDeps, type SetupFacts } from '../gate/setup';
import { followAllowance } from '../gate/follow';
import { allowanceJournal } from '../gate/journal';
import { submitAllowance } from '../gate/submit';
import { SEND_WITHIN_MS } from '../gate/constants';
import { createLiteChain, createLiteObserve } from './litesvm-chain';
import { fakeDeviceKeyStore } from './fake-idb';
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

async function contactsOf(count: number): Promise<BookEntry[]> {
  const entries: BookEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const key = await generateKeyPairSigner();
    entries.push({ name: `Person ${String(index + 1)}`, address: key.address, setAside: null });
  }
  return entries;
}

async function funded(): Promise<{ svm: LiteSVM; main: KeyPairSigner }> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(2n * SOL));
  await fundAta(svm, main.address, USDC, 10n * DOLLAR);
  await fundAta(svm, main.address, USDT, 10n * DOLLAR);
  return { svm, main };
}

async function drafted(main: KeyPairSigner, contacts: readonly BookEntry[]) {
  const input: DraftInput = {
    userId: 'user-1',
    wallet: main.address,
    contacts,
    amounts: { sol: 1_000_000n, usdc: 1_000_000n, usdt: 1_000_000n },
    quote: 90,
    sol: SOL_FEED,
    discovery: { ok: true, accounts: [], nextAbsent: { n: 0, config: main.address } },
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  const result = await draftSetup(input, {
    store: fakeDeviceKeyStore(),
    persistence: persistence(),
  });
  return result;
}

function bytesOf(svm: LiteSVM, config: Address): Uint8Array | null {
  const account = svm.getAccount(config);
  if (!account.exists) return null;
  return Uint8Array.from(account.data);
}

function depsOf(
  svm: LiteSVM,
  chain: ReturnType<typeof createLiteChain>,
  observe: ObservationRpc,
  now: () => number,
  device: Address,
): SetupDeps {
  return {
    chain,
    observe,
    now,
    journal: allowanceJournal(() => memoryDatabase().factory),
    locks: memoryLocks(),
    userId: 'user-1',
    pin: () => Promise.resolve({ ok: true, slot: svm.getClock().slot }),
    delay: HANG,
    deviceAddress: () => Promise.resolve(device),
  };
}

async function land(
  svm: LiteSVM,
  main: KeyPairSigner,
  facts: () => Promise<SetupFacts>,
  deps: SetupDeps,
  step: number,
): Promise<Uint8Array> {
  const gated = await gateSetupStep(facts, step, deps);
  expect(gated.ok, gated.ok ? '' : gated.code).toBe(true);
  if (!gated.ok) throw new Error(gated.code);
  const signed = await signAllowance(signing(main), gated.permit, () =>
    Promise.resolve(gated.permit),
  );
  expect(signed.ok).toBe(true);
  if (!signed.ok) throw new Error(signed.failure);
  const sent = await submitAllowance({
    permit: signed.value.permit,
    signed: signed.value.bytes,
    userId: 'user-1',
    chain: deps.chain,
    journal: deps.journal,
    delay: HANG,
    markStarted: () => Promise.resolve(true),
  });
  expect(sent.ok, sent.ok ? '' : sent.code).toBe(true);
  if (!sent.ok) throw new Error(sent.code);
  const followed = await followAllowance(deps.chain, sent.sent, deps.journal, HANG);
  expect(followed.verdict).toBe('final');
  expect((await deps.journal.get('user-1')).status).toBe('empty');
  return gated.configAfter;
}

async function ready(contacts: number, transactions: number): Promise<void> {
  const { svm, main } = await funded();
  const plan = await drafted(main, await contactsOf(contacts));
  expect(plan.ok).toBe(true);
  if (!plan.ok) throw new Error(plan.code);
  expect(plan.plan.transactions).toHaveLength(transactions);
  const chain = createLiteChain(svm);
  const observe = createLiteObserve(svm);
  const deps = depsOf(svm, chain, observe, () => NOW, plan.input.device);
  let previous: Uint8Array | null = null;
  for (let step = 0; step < plan.plan.transactions.length; step += 1) {
    const facts = (): Promise<SetupFacts> =>
      Promise.resolve({
        session: main.address,
        input: plan.input,
        config: plan.config,
        previousConfig: previous,
        n: plan.n,
      });
    previous = await land(svm, main, facts, deps, step);
    const onChain = bytesOf(svm, plan.config);
    expect(onChain).not.toBeNull();
    expect(Buffer.from(previous).equals(Buffer.from(onChain ?? new Uint8Array()))).toBe(true);
  }
  const data = bytesOf(svm, plan.config);
  if (data === null) throw new Error('config missing');
  const match = await matchesPreset(readAllowance(data, 0n), plan.plan.preset);
  expect(match.ok).toBe(true);
}

describe('setup through the gate', () => {
  it('sets up without contacts, from the draft to a preset the chain matches', async () => {
    await ready(0, 2);
  });

  it('sets up the beta shape with three contacts, in three transactions', async () => {
    await ready(3, 3);
  });

  it('refuses a permit once the gate clock is past the send window', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) throw new Error(plan.code);
    let now = NOW;
    const chain = createLiteChain(svm);
    const deps = depsOf(svm, chain, createLiteObserve(svm), () => now, plan.input.device);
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
    now = NOW + SEND_WITHIN_MS + 1;
    let sentCount = 0;
    const watching = {
      ...chain,
      sendTransaction: (encoded: string) => {
        sentCount += 1;
        return chain.sendTransaction(encoded);
      },
    };
    const sent = await submitAllowance({
      permit: signed.value.permit,
      signed: signed.value.bytes,
      userId: 'user-1',
      chain: watching,
      journal: deps.journal,
      delay: HANG,
    });
    expect(sent).toMatchObject({ ok: false, code: 'stale' });
    expect(sentCount).toBe(0);
  });

  it('sends nothing when the start mark never answers, and leaves no journal row', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) throw new Error(plan.code);
    const chain = createLiteChain(svm);
    const deps = depsOf(svm, chain, createLiteObserve(svm), () => NOW, plan.input.device);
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
    const order: string[] = [];
    const watching = {
      ...chain,
      sendTransaction: (encoded: string) => {
        order.push('send');
        return chain.sendTransaction(encoded);
      },
    };
    const sent = await submitAllowance({
      permit: signed.value.permit,
      signed: signed.value.bytes,
      userId: 'user-1',
      chain: watching,
      journal: deps.journal,
      delay: (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, Math.min(ms, 50));
        }),
      markStarted: (userId) => {
        order.push(`mark ${userId}`);
        return deps.journal.get('user-1').then((read) => {
          expect(read.status).toBe('ok');
          return new Promise<boolean>(() => undefined);
        });
      },
    });
    expect(sent).toEqual({ ok: false, code: 'journal_failed' });
    expect(order).toEqual(['mark user-1']);
    expect((await deps.journal.get('user-1')).status).toBe('empty');
  });
});

async function draftAmount(main: KeyPairSigner, contacts: readonly BookEntry[], sol: bigint) {
  const input: DraftInput = {
    userId: 'user-1',
    wallet: main.address,
    contacts,
    amounts: { sol, usdc: 0n, usdt: 0n },
    quote: 90,
    sol: SOL_FEED,
    discovery: { ok: true, accounts: [], nextAbsent: { n: 0, config: main.address } },
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  return draftSetup(input, { store: fakeDeviceKeyStore(), persistence: persistence() });
}

async function fieldMost(
  chain: ReturnType<typeof createLiteChain>,
  balance: bigint,
  main: KeyPairSigner,
  contacts: readonly BookEntry[],
): Promise<bigint | null> {
  const preview = await draftAmount(main, contacts, 1n);
  if (!preview.ok) return null;
  const bytes = configBytesOf(preview.plan.transactions);
  const rents = await knownRents(chain, bytes);
  const sized = sizeAllowance(90, SOL_FEED, contacts.length > 0);
  if (rents === null || !sized.ok) return null;
  const field = fieldsFor(
    sized.value,
    { SOL: balance, USDC: 0n, USDT: 0n },
    solRoom(balance, rents, preview.plan.transactions.length),
  ).find((item) => item.symbol === 'SOL');
  return field?.mostBase ?? 0n;
}

describe('the SOL reserve on setup', () => {
  it('counts the finished allowance account in the rents the field keeps back', async () => {
    const svm = createSvm();
    const chain = createLiteChain(svm);
    const main = await generateKeyPairSigner();
    const plan = await draftAmount(main, await contactsOf(3), 1n);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const configBytes = configBytesOf(plan.plan.transactions);
    const rents = await knownRents(chain, configBytes);
    const walletRent = svm.minimumBalanceForRentExemption(0n);
    const tokenRent = svm.minimumBalanceForRentExemption(BigInt(getTokenSize()));
    const configRent = svm.minimumBalanceForRentExemption(BigInt(configBytes));
    expect(rents).toBe(walletRent + tokenRent * 3n + configRent);
  });

  it('refuses a 0.042 SOL wallet before step 0 when the amount leaves the reserve', async () => {
    const balance = 42_000_000n;
    const svm = createSvm();
    setAllMints(svm);
    const main = await generateKeyPairSigner();
    svm.airdrop(main.address, lamports(balance));
    const chain = createLiteChain(svm);
    const walletRent = svm.minimumBalanceForRentExemption(0n);
    const tokenRent = svm.minimumBalanceForRentExemption(BigInt(getTokenSize()));
    const sized = sizeAllowance(90, SOL_FEED, true);
    expect(sized.ok).toBe(true);
    if (!sized.ok) return;
    const offered = fieldsFor(
      sized.value,
      { SOL: balance, USDC: 0n, USDT: 0n },
      solRoom(balance, walletRent + tokenRent * 3n, 3),
    ).find((field) => field.symbol === 'SOL');
    const plan = await draftAmount(main, await contactsOf(3), offered?.mostBase ?? 0n);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const deps = depsOf(svm, chain, createLiteObserve(svm), () => NOW, plan.input.device);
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
    expect(gated).toEqual({ ok: false, code: 'sol_reserve' });
    expect(svm.getAccount(plan.config).exists).toBe(false);
  });

  it('finishes a 0.042 SOL wallet that funds only what the field offers', async () => {
    const balance = 42_000_000n;
    const svm = createSvm();
    setAllMints(svm);
    const main = await generateKeyPairSigner();
    svm.airdrop(main.address, lamports(balance));
    const chain = createLiteChain(svm);
    const contacts = await contactsOf(3);
    const most = await fieldMost(chain, balance, main, contacts);
    expect(most).not.toBeNull();
    if (most === null) return;
    const plan = await draftAmount(main, contacts, most);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.plan.transactions).toHaveLength(3);
    const deps = depsOf(svm, chain, createLiteObserve(svm), () => NOW, plan.input.device);
    let previous: Uint8Array | null = null;
    for (let step = 0; step < plan.plan.transactions.length; step += 1) {
      const facts = (): Promise<SetupFacts> =>
        Promise.resolve({
          session: main.address,
          input: plan.input,
          config: plan.config,
          previousConfig: previous,
          n: plan.n,
        });
      previous = await land(svm, main, facts, deps, step);
    }
    const config = svm.getAccount(plan.config);
    expect(config.exists).toBe(true);
    if (!config.exists) return;
    expect(config.data.length).toBe(configBytesOf(plan.plan.transactions));
  });

  it('refuses at step 0 when later steps would leave no reserve', async () => {
    const balance = 42_000_000n;
    const svm = createSvm();
    setAllMints(svm);
    const main = await generateKeyPairSigner();
    svm.airdrop(main.address, lamports(balance));
    const chain = createLiteChain(svm);
    const contacts = await contactsOf(3);
    const most = await fieldMost(chain, balance, main, contacts);
    expect(most).not.toBeNull();
    if (most === null) return;
    const plan = await draftAmount(main, contacts, most + 1_000_000n);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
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
      depsOf(svm, chain, createLiteObserve(svm), () => NOW, plan.input.device),
    );
    expect(gated).toEqual({ ok: false, code: 'sol_reserve' });
    expect(svm.getAccount(plan.config).exists).toBe(false);
  });
});

describe('a clean approval', () => {
  it('shows no change on a clean three-step setup, though the plan still differs', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, await contactsOf(3));
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const chain = createLiteChain(svm);
    const deps = depsOf(svm, chain, createLiteObserve(svm), () => NOW, plan.input.device);
    const refs = { current: emptyRefs() };
    refs.current.draft = plan;
    const ask = (
      _chain: ReturnType<typeof createLiteChain>,
      _userId: string,
      draft: Drafted,
      step: number,
      previous: Uint8Array | null,
    ) =>
      gateSetupStep(
        () =>
          Promise.resolve({
            session: main.address,
            input: draft.input,
            config: draft.config,
            previousConfig: previous,
            n: draft.n,
          }),
        step,
        deps,
      );
    let previous: Uint8Array | null = null;
    for (let step = 0; step < plan.plan.transactions.length; step += 1) {
      refs.current.previous = previous;
      const events: SetupEvent[] = [];
      await loadPermit(
        'user-1',
        main.address,
        step,
        chain,
        refs,
        (event) => {
          events.push(event);
        },
        () => undefined,
        () => true,
        ask,
      );
      const shown = refs.current.shown;
      expect(shown, events.map((event) => event.type).join(',')).not.toBeNull();
      if (shown === null) return;
      const planned = plannedFigures(plan.plan.transactions[step]?.effects ?? []);
      expect(changedKeys(planned, figuresFromPermit(shown)).length).toBeGreaterThan(0);
      expect(events).toEqual([{ type: 'permit', changes: [] }]);
      expect(figuresFromPermit(shown).deposits).toBeGreaterThan(0n);
      previous = await land(
        svm,
        main,
        () =>
          Promise.resolve({
            session: main.address,
            input: plan.input,
            config: plan.config,
            previousConfig: previous,
            n: plan.n,
          }),
        deps,
        step,
      );
    }
  });
});

describe('two permits for one setup step', () => {
  it('sends one and refuses the other, then still refuses once the lock is free', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    const locks = memoryLocks();
    const chain = createLiteChain(svm);
    const deps = {
      chain,
      observe: createLiteObserve(svm),
      now: () => NOW,
      journal,
      locks,
      userId: 'user-1',
      pin: () => Promise.resolve({ ok: true as const, slot: svm.getClock().slot }),
      delay: HANG,
      deviceAddress: () => Promise.resolve(plan.input.device),
    };
    const facts = (): Promise<SetupFacts> =>
      Promise.resolve({
        session: main.address,
        input: plan.input,
        config: plan.config,
        previousConfig: null,
        n: plan.n,
      });
    const gateOne = await gateSetupStep(facts, 0, deps);
    expect(gateOne.ok, gateOne.ok ? '' : gateOne.code).toBe(true);
    if (!gateOne.ok) return;
    const signedOne = await signAllowance(signing(main), gateOne.permit, () =>
      Promise.resolve(gateOne.permit),
    );
    expect(signedOne.ok).toBe(true);
    if (!signedOne.ok) return;
    svm.expireBlockhash();
    const gateTwo = await gateSetupStep(facts, 0, deps);
    expect(gateTwo.ok, gateTwo.ok ? '' : gateTwo.code).toBe(true);
    if (!gateTwo.ok) return;
    const signedTwo = await signAllowance(signing(main), gateTwo.permit, () =>
      Promise.resolve(gateTwo.permit),
    );
    expect(signedTwo.ok).toBe(true);
    if (!signedTwo.ok) return;
    expect(Buffer.from(signedOne.value.bytes).equals(Buffer.from(signedTwo.value.bytes))).toBe(
      false,
    );
    let sends = 0;
    const watching = {
      sendTransaction: (encoded: string) => {
        sends += 1;
        return chain.sendTransaction(encoded);
      },
    };
    const pin = () =>
      Promise.resolve({ ok: true as const, slot: svm.getClock().slot, source: 'litesvm' });
    const markStarted = () => Promise.resolve(true);
    const first = {
      permit: signedOne.value.permit,
      signed: signedOne.value.bytes,
      userId: 'user-1',
      chain: watching,
      journal,
      delay: HANG,
      markStarted,
    };
    const second = {
      permit: signedTwo.value.permit,
      signed: signedTwo.value.bytes,
      userId: 'user-1',
      chain: watching,
      journal,
      delay: HANG,
      markStarted,
    };
    const [left, right] = await Promise.all([
      sendSetup(first, pin, locks),
      sendSetup(second, pin, locks),
    ]);
    const landed = [left, right].filter((result) => result.ok);
    expect(landed).toHaveLength(1);
    expect(sends).toBe(1);
    const refused = left.ok ? right : left;
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(['busy', 'unresolved_journal']).toContain(refused.code);
    const loser = left.ok ? second : first;
    const again = await sendSetup(loser, pin, locks);
    expect(again).toEqual({ ok: false, code: 'unresolved_journal' });
    expect(sends).toBe(1);
  });
});

describe('the id and the device key', () => {
  it('refuses an id that was not derived from n, before it compiles', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const chain = createLiteChain(svm);
    let compiled = false;
    const watching = {
      ...chain,
      getLatestBlockhash: () => {
        compiled = true;
        return chain.getLatestBlockhash();
      },
    };
    const deps = depsOf(svm, watching, createLiteObserve(svm), () => NOW, plan.input.device);
    const gated = await gateSetupStep(
      () =>
        Promise.resolve({
          session: main.address,
          input: { ...plan.input, id: new Uint8Array(32).fill(9) },
          config: plan.config,
          previousConfig: null,
          n: plan.n,
        }),
      0,
      { ...deps, deviceAddress: () => Promise.resolve(plan.input.device) },
    );
    expect(gated).toEqual({ ok: false, code: 'invalid_input' });
    expect(compiled).toBe(false);
  });

  it('refuses a device key that is not the one in the store, before it compiles', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const stranger = await generateKeyPairSigner();
    const chain = createLiteChain(svm);
    let compiled = false;
    const watching = {
      ...chain,
      getLatestBlockhash: () => {
        compiled = true;
        return chain.getLatestBlockhash();
      },
    };
    const deps = depsOf(svm, watching, createLiteObserve(svm), () => NOW, plan.input.device);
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
      { ...deps, deviceAddress: () => Promise.resolve(stranger.address) },
    );
    expect(gated).toEqual({ ok: false, code: 'device_key' });
    expect(compiled).toBe(false);
  });
});

describe('a permit that does not load', () => {
  it('does not go quiet at the first step, and asks to try again', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const refs = { current: emptyRefs() };
    refs.current.draft = plan;
    const events: SetupEvent[] = [];
    let note: SetupNote | null = null;
    await loadPermit(
      'user-1',
      main.address,
      0,
      createLiteChain(svm),
      refs,
      (event) => {
        events.push(event);
      },
      (update) => {
        const next = typeof update === 'function' ? update(emptyRun()) : update;
        note = next.note;
      },
      () => true,
      () => Promise.resolve({ ok: false as const, code: 'chain_unavailable' as const }),
    );
    expect(note).toBeNull();
    expect(events).toEqual([{ type: 'failed' }]);
  });

  it('shows the exits when the account is not the one this step needs', async () => {
    const { svm, main } = await funded();
    const plan = await drafted(main, []);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const refs = { current: emptyRefs() };
    refs.current.draft = plan;
    const events: SetupEvent[] = [];
    await loadPermit(
      'user-1',
      main.address,
      0,
      createLiteChain(svm),
      refs,
      (event) => {
        events.push(event);
      },
      () => undefined,
      () => true,
      () => Promise.resolve({ ok: false as const, code: 'step_not_landed' as const }),
    );
    expect(events).toEqual([{ type: 'halfway' }]);
    events.length = 0;
    await loadPermit(
      'user-1',
      main.address,
      1,
      createLiteChain(svm),
      refs,
      (event) => {
        events.push(event);
      },
      () => undefined,
      () => true,
      () => Promise.resolve({ ok: false as const, code: 'chain_unavailable' as const }),
    );
    expect(events).toEqual([{ type: 'failed' }]);
    events.length = 0;
    await loadPermit(
      'user-1',
      main.address,
      1,
      createLiteChain(svm),
      refs,
      (event) => {
        events.push(event);
      },
      () => undefined,
      () => true,
      () => Promise.resolve({ ok: false as const, code: 'unexpected_role' as const }),
    );
    expect(events).toEqual([{ type: 'halfway' }]);
  });
});
