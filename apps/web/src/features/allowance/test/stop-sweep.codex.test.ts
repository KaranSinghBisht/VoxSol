import {
  generateKeyPairSigner,
  getBase64Decoder,
  getTransactionDecoder,
  lamports,
} from '@solana/kit';
import { allowanceId, decodeSwigState, planSetup } from '@voxsol/allowance';
import {
  accountData,
  betaInput,
  createSvm,
  DOLLAR,
  ata,
  fundAta,
  lamportsOf,
  makeContacts,
  setAllMints,
  SOL,
  tokenBalance,
  USDC,
  USDT,
} from '@voxsol/allowance/testing';
import { expect, it } from 'vitest';
import { signDevice } from '@/features/signing/sign-device';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import { loadDeviceSigner } from '../device/key';
import { allowanceJournal, gateMoveHome, gateSetupStep, gateStop } from '../gate';
import { PASSKEY_COMPUTE } from '../gate/constants';
import {
  consumePermit,
  readSignedPermit,
  unsignedWire,
  type AllowancePermit,
} from '../gate/permit';
import type { SetupFacts } from '../gate/setup';
import { gateSweep } from '../gate/sweep';
import { SWEEP_FEE } from '../gate/sweep-check';
import { chainOf, factsOf, type ExitWorld } from './exit-world';
import { fakeDeviceKeyStore } from './fake-idb';
import { createLiteObserve, type LiteChain } from './litesvm-chain';
import { memoryDatabase, memoryLocks } from './memory';

const now = () => 1_000_000;

async function setup(count: number) {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  const device = await generateKeyPairSigner();
  const store = fakeDeviceKeyStore();
  await store.putIfAbsent({ userId: 'local', keyPair: device.keyPair });
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, 100n * DOLLAR);
  await fundAta(svm, main.address, USDT, 100n * DOLLAR);
  const contacts = await makeContacts(svm, count);
  const id = await allowanceId(main.address, 0);
  const input = { ...betaInput(main, device, contacts), id, computeBudget: PASSKEY_COMPUTE };
  const planned = await planSetup(input);
  if (!planned.ok) throw new Error(planned.refusal.code);
  const { config, wallet } = planned.value.accounts;
  const world = { svm, main, config, wallet };
  const chain = chainOf(world);
  const deps = {
    chain,
    now,
    observe: createLiteObserve(svm),
    userId: 'local',
    journal: allowanceJournal(() => memoryDatabase().factory),
    locks: memoryLocks(),
    pin: () => Promise.resolve({ ok: true as const, slot: svm.getClock().slot }),
    deviceAddress: () => Promise.resolve(device.address),
  };
  let previousConfig: Uint8Array | null = null;
  for (const step of planned.value.transactions.keys()) {
    const facts: SetupFacts = { session: main.address, input, config, previousConfig, n: 0 };
    const gated = await gateSetupStep(() => Promise.resolve(facts), step, deps);
    if (!gated.ok) throw new Error(gated.code);
    await sendMain(world, chain, gated.permit);
    previousConfig = gated.configAfter;
    expect(accountData(svm, config)).toEqual(previousConfig);
  }
  return { world, store, device: device.address, chain };
}

async function sendMain({ main }: ExitWorld, chain: LiteChain, permit: AllowancePermit) {
  expect(permit.summary.feeLamports).toBe(15_000n);
  expect(consumePermit(permit, main.address)).toBe(true);
  const wire = unsignedWire(permit);
  if (!wire) throw new Error('Missing main message');
  const signed = await signLikePrivy(wire, main.keyPair, main.address);
  const verified = await readSignedPermit(permit, signed);
  if (!verified) throw new Error('Missing main signature');
  const sent = await chain.sendTransaction(getBase64Decoder().decode(signed));
  expect(sent).toEqual({ ok: true, value: verified.signature });
  expect(await chain.getSignatureStatus(verified.signature)).toMatchObject({
    ok: true,
    value: { value: { state: 'finalized', failed: false } },
  });
}

async function stop(world: ExitWorld, chain: LiteChain, ids: number[]) {
  const { main, config, svm } = world;
  const gated = await gateStop(() => factsOf(world), { chain, now });
  if (!gated.ok) throw new Error(gated.code);
  expect(gated.permit.summary.removedRoleIds).toEqual(ids);
  expect(gated.permit.summary.remainingRoleIds).toEqual([]);
  await sendMain(world, chain, gated.permit);
  const state = decodeSwigState(accountData(svm, config));
  expect(state.roles.map((r) => [r.id, r.authority])).toEqual([[0, main.address]]);
}

it.each([0, 3])(
  'stops with %i contacts and sweeps the simulated bytes using the stored key',
  async (count) => {
    const { world, store, device, chain } = await setup(count);
    const { main, config, svm } = world;
    const balance = lamportsOf(svm, device);
    await stop(world, chain, count === 0 ? [1] : [1, 2]);
    expect(lamportsOf(svm, device)).toBe(balance);
    const mainBefore = lamportsOf(svm, main.address);
    const simulated: Uint8Array[] = [];
    const gated = await gateSweep(
      { main: main.address, device, config, balance },
      {
        now,
        chain: {
          ...chain,
          simulateExact: (request) => {
            simulated.push(Uint8Array.from(request.transaction.messageBytes));
            return chain.simulateExact(request);
          },
        },
      },
    );
    if (!gated.ok) throw new Error(gated.code);
    const loaded = await loadDeviceSigner(store, 'local', {
      persistence: { persist: () => Promise.resolve(true), persisted: () => Promise.resolve(true) },
    });
    if (!loaded.ok) throw new Error(loaded.problem);
    const signed = await signDevice(
      loaded.signer,
      gated.permit,
      () => Promise.resolve(gated.permit),
      now,
    );
    if (!signed.ok) throw new Error(signed.failure);
    const { bytes } = signed.value;
    expect(simulated).toEqual([
      Uint8Array.from(getTransactionDecoder().decode(bytes).messageBytes),
    ]);
    const sent = await chain.sendTransaction(getBase64Decoder().decode(bytes));
    expect(sent.ok, chain.lastFailure()).toBe(true);
    expect(lamportsOf(svm, device)).toBe(0n);
    expect(lamportsOf(svm, main.address) - mainBefore).toBe(balance - SWEEP_FEE);
    expect(decodeSwigState(accountData(svm, config)).roleCount).toBe(1);
  },
);

it('returns tokens after a one-contact setup and Stop while keeping the root config intact', async () => {
  const { world, chain } = await setup(1);
  await stop(world, chain, [1, 2]);
  const { main, svm, config } = world;
  const before = Uint8Array.from(accountData(svm, config));
  const home = await gateMoveHome(
    () => factsOf(world),
    { unwrapSol: true, closeTokenAccounts: true },
    { chain, now },
  );
  if (!home.ok) throw new Error(home.code);
  await sendMain(world, chain, home.permit);
  expect(accountData(svm, config)).toEqual(before);
  for (const mint of [USDC, USDT]) {
    expect(tokenBalance(svm, await ata(main.address, mint))).toBe(100n * DOLLAR);
    expect(svm.getAccount(await ata(world.wallet, mint)).exists).toBe(false);
  }
});
