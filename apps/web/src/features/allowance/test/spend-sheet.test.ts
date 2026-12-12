import { getAddressDecoder } from '@solana/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { SignedDevice } from '@/features/signing/sign-device';
import type { AllowancePermit } from '../gate/permit';
import type { SpendDeps } from '../gate/spend-types';
import { showSheet } from '../spend/machine';
import { createBag, type Bag, type OfferSets } from '../spend/offer-bag';
import { begin, cancelSheet, tap } from '../spend/offer-actions';
import type { Sentence } from '../spend/offer-model';
import type { Settled } from '../spend/offer-send';
import type { StoredAsk } from '../spend/offer-run';

const signDevice = vi.hoisted(() => vi.fn());
const sendSigned = vi.hoisted(() => vi.fn());
const openDeviceKeyStore = vi.hoisted(() => vi.fn());
const loadDeviceSigner = vi.hoisted(() => vi.fn());
const gatePay = vi.hoisted(() => vi.fn());
const fetchScreen = vi.hoisted(() => vi.fn());

vi.mock('@/features/signing/sign-device', () => ({ signDevice }));
vi.mock('../spend/offer-send', () => ({
  sendSigned,
  settleSignature: vi.fn(),
  thrownAfterSend: () => 'not_sent',
}));
vi.mock('../device/store', async () => {
  const actual = await vi.importActual<typeof import('../device/store')>('../device/store');
  return { ...actual, openDeviceKeyStore };
});
vi.mock('../device/key', async () => {
  const actual = await vi.importActual<typeof import('../device/key')>('../device/key');
  return { ...actual, loadDeviceSigner };
});
vi.mock('../gate/spend', async () => {
  const actual = await vi.importActual<typeof import('../gate/spend')>('../gate/spend');
  return { ...actual, gatePay };
});
vi.mock('../spend/offer-post', async () => {
  const actual = await vi.importActual<typeof import('../spend/offer-post')>('../spend/offer-post');
  return { ...actual, fetchScreen };
});

const ADDRESS = getAddressDecoder().decode(new Uint8Array(32).fill(4));
const ASK = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function permit(): AllowancePermit {
  return { summary: { staleAtMs: Date.now() + 60_000 } } as AllowancePermit;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setsFor(held: Bag): OfferSets {
  return {
    machine: (next) => {
      held.machine = next;
    },
    sentence: (next: Sentence | null) => {
      held.sentence = next;
    },
    look: () => undefined,
    label: () => undefined,
  };
}

function payForm(value: string) {
  return { contact: ADDRESS, name: 'A', token: 'USDC' as const, value, unit: 'token' as const };
}

function sheetBag(): Bag {
  const held = createBag();
  held.userId = 'user-1';
  held.chain = { check: {} } as unknown as BrowserChain;
  held.pay = payForm('1');
  held.trade = null;
  held.requestId = ASK;
  return held;
}

function flightBag(): Bag {
  const held = sheetBag();
  held.signer = { address: ADDRESS, signTransactions: () => Promise.resolve([]) };
  held.deps = {
    userId: 'user-1',
    journal: held.journal,
    now: () => Date.now(),
    chain: {} as SpendDeps['chain'],
    load: () => Promise.resolve(null),
  };
  held.stored = {
    role: 'pay',
    pay: { contact: ADDRESS, mint: ADDRESS, amount: 1_000_000n },
    trade: null,
    contact: ADDRESS,
    requestId: ASK,
    sol: null,
  } satisfies StoredAsk;
  held.machine = showSheet('trade', permit(), 'none');
  return held;
}

function signedOk(held: Bag): Signed<SignedDevice> {
  const sheet = held.machine?.permit ?? permit();
  return {
    ok: true,
    value: { permit: sheet, bytes: new Uint8Array([1]) },
    timing: { mfaMs: 1, signMs: 1 },
  };
}

/** What a user switch does when the new person already has a journal row: a new generation. */
function switchUser(held: Bag): void {
  held.generation += 1;
  held.userId = 'user-2';
  held.pay = payForm('9');
}

async function openAndCancel(held: Bag, sets: OfferSets): Promise<void> {
  await begin(held, sets);
  expect(held.machine?.phase).toBe('sheet');
  cancelSheet(held, sets);
  expect(held.machine).toBeNull();
}

describe('the sheet taken at the click', () => {
  beforeEach(() => {
    signDevice.mockReset();
    sendSigned.mockReset();
    openDeviceKeyStore.mockReset();
    loadDeviceSigner.mockReset();
    gatePay.mockReset();
    fetchScreen.mockReset();
    openDeviceKeyStore.mockResolvedValue({});
    loadDeviceSigner.mockResolvedValue({
      ok: true,
      signer: { address: ADDRESS, signTransactions: () => Promise.resolve([]) },
    });
    gatePay.mockResolvedValue({ ok: true, permit: permit() });
    fetchScreen.mockResolvedValue('clear');
  });

  it('keeps the ask and the form from the click when both change during the key load', async () => {
    const held = sheetBag();
    const sets = setsFor(held);
    let release: () => void = () => undefined;
    openDeviceKeyStore.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            held.pay = payForm('9');
            held.requestId = OTHER;
            resolve({});
          };
        }),
    );
    const started = begin(held, sets);
    release();
    await started;
    expect(held.requestId).toBe(OTHER);
    expect(held.pay?.value).toBe('9');
    expect(held.stored?.requestId).toBe(ASK);
    expect(held.stored?.pay?.amount).toBe(1_000_000n);
    expect(held.machine?.phase).toBe('sheet');
  });

  it('lets the new user open and cancel after a switch while the send is in flight', async () => {
    const held = flightBag();
    const sets = setsFor(held);
    const sign = deferred<Signed<SignedDevice>>();
    const sent = deferred<Settled>();
    signDevice.mockReturnValue(sign.promise);
    sendSigned.mockReturnValue(sent.promise);
    tap(held, sets);
    sign.resolve(signedOk(held));
    await sign.promise;
    expect(sendSigned).toHaveBeenCalledOnce();
    switchUser(held);
    sent.resolve('confirmed');
    await sent.promise;
    expect(held.busy).toBe(false);
    expect(held.machine).toBeNull();
    await openAndCancel(held, sets);
  });

  it('lets the new user open and cancel when the signature arrives after the switch', async () => {
    const held = flightBag();
    const sets = setsFor(held);
    const sign = deferred<Signed<SignedDevice>>();
    signDevice.mockReturnValue(sign.promise);
    tap(held, sets);
    switchUser(held);
    sign.resolve(signedOk(held));
    await sign.promise;
    expect(sendSigned).not.toHaveBeenCalled();
    expect(held.busy).toBe(false);
    expect(held.machine).toBeNull();
    await openAndCancel(held, sets);
  });

  it('lets the new user open and cancel when the signature fails after the switch', async () => {
    const held = flightBag();
    const sets = setsFor(held);
    const sign = deferred<Signed<SignedDevice>>();
    signDevice.mockReturnValue(sign.promise);
    tap(held, sets);
    switchUser(held);
    const failed = sign.promise.then(
      () => undefined,
      () => undefined,
    );
    sign.reject(new Error('sign broke'));
    await failed;
    expect(sendSigned).not.toHaveBeenCalled();
    expect(held.busy).toBe(false);
    expect(held.machine).toBeNull();
    await openAndCancel(held, sets);
  });
});
