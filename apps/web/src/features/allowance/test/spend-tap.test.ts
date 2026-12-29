import { readFileSync } from 'node:fs';
import { getAddressDecoder } from '@solana/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { SignedDevice } from '@/features/signing/sign-device';
import type { AllowancePermit } from '../gate/permit';
import type { SpendDeps } from '../gate/spend-types';
import { showSheet } from '../spend/machine';
import { createBag, type Bag, type OfferSets } from '../spend/offer-bag';
import { cancelSheet, pinnedTarget, sheetLocked, tap } from '../spend/offer-actions';
import type { Sentence } from '../spend/offer-model';
import type * as OfferSend from '../spend/offer-send';
import type { ClaimTarget, Settled } from '../spend/offer-send';
import type { StoredAsk } from '../spend/offer-run';

const signDevice = vi.hoisted(() => vi.fn());
const sendSigned = vi.hoisted(() => vi.fn());

vi.mock('@/features/signing/sign-device', () => ({ signDevice }));
vi.mock('../spend/offer-send', async (original) => ({
  ...(await original<typeof OfferSend>()),
  sendSigned,
  settleSignature: vi.fn(),
}));

const ADDRESS = getAddressDecoder().decode(new Uint8Array(32).fill(4));
const ASK = '11111111-1111-4111-8111-111111111111';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function permit(): AllowancePermit {
  return { summary: { staleAtMs: Date.now() + 60_000 } } as AllowancePermit;
}

function storedAsk(): StoredAsk {
  return {
    role: 'pay',
    pay: { contact: ADDRESS, mint: ADDRESS, amount: 1_000n },
    trade: null,
    contact: ADDRESS,
    requestId: ASK,
    sol: null,
  };
}

function ready(): Bag {
  const held = createBag();
  held.userId = 'user-1';
  held.signer = {
    address: ADDRESS,
    signTransactions: () => Promise.resolve([]),
  };
  held.deps = {
    userId: 'user-1',
    journal: held.journal,
    now: () => Date.now(),
    chain: {} as SpendDeps['chain'],
    load: () => Promise.resolve(null),
  };
  held.chain = { mark: 'first' } as unknown as BrowserChain;
  held.stored = storedAsk();
  held.pay = { contact: ADDRESS, name: 'A', token: 'USDC', value: '1', unit: 'token' };
  held.machine = showSheet('trade', permit(), 'none');
  return held;
}

function setsFor(held: Bag): { sets: OfferSets; sentence: () => Sentence | null } {
  let sentence: Sentence | null = null;
  const sets: OfferSets = {
    machine: (next) => {
      held.machine = next;
    },
    sentence: (next) => {
      held.sentence = next;
      sentence = next;
    },
    look: () => undefined,
    label: () => undefined,
  };
  return { sets, sentence: () => sentence };
}

describe('a tap', () => {
  beforeEach(() => {
    signDevice.mockReset();
    sendSigned.mockReset();
  });

  it('claims and sends what was on the sheet when the tap happened', async () => {
    const held = ready();
    const originalDeps = held.deps;
    const originalChain = held.chain;
    const original = pinnedTarget(held);
    const { sets, sentence } = setsFor(held);
    const sign = deferred<Signed<SignedDevice>>();
    const sent = deferred<Settled>();
    const seen: { deps: SpendDeps | null; chain: BrowserChain | null; target: ClaimTarget | null } =
      { deps: null, chain: null, target: null };
    signDevice.mockReturnValue(sign.promise);
    sendSigned.mockImplementation(
      (deps: SpendDeps, chain: BrowserChain, _signed: SignedDevice, target: ClaimTarget | null) => {
        seen.deps = deps;
        seen.chain = chain;
        seen.target = target;
        return sent.promise;
      },
    );
    tap(held, sets);
    await beginWhile(held, sets);
    const sheetDeps = held.deps;
    const sheetStored = held.stored;
    if (sheetDeps === null || sheetStored === null || sheetStored.pay === null) {
      throw new Error('sheet');
    }
    held.deps = { ...sheetDeps, userId: 'other' };
    held.chain = { mark: 'second' } as unknown as BrowserChain;
    held.stored = {
      ...sheetStored,
      role: 'trade',
      requestId: '22222222-2222-4222-8222-222222222222',
      pay: { ...sheetStored.pay, amount: 9n },
    };
    held.pay = { contact: ADDRESS, name: 'B', token: 'SOL', value: '9', unit: 'inr' };
    held.userId = 'other';
    const sheet = held.machine?.permit ?? permit();
    sign.resolve({
      ok: true,
      value: { permit: sheet, bytes: new Uint8Array([1]) },
      timing: { mfaMs: 1, signMs: 1 },
    });
    await sign.promise;
    expect(seen.deps).toBe(originalDeps);
    expect(seen.chain).toBe(originalChain);
    expect(seen.target).toEqual(original);
    sent.resolve('cannot_tell');
    await sent.promise;
    expect(sentence()).toBe('cannotTellPay');
  });

  it.each<[string, boolean, Sentence]>([
    ['it cannot tell, once the payment was posted', true, 'cannotTellPay'],
    ['nothing was sent, before that', false, 'notSent'],
  ])('that breaks partway says %s', async (_says, posted, words) => {
    const held = ready();
    const { sets, sentence } = setsFor(held);
    signDevice.mockResolvedValue({
      ok: true,
      value: { permit: held.machine?.permit ?? permit(), bytes: new Uint8Array([1]) },
      timing: { mfaMs: 1, signMs: 1 },
    });
    sendSigned.mockImplementation((...given: Parameters<typeof OfferSend.sendSigned>) => {
      if (posted) given[5]?.onPosted?.();
      return Promise.reject(new Error('the page broke'));
    });
    tap(held, sets);
    await beginWhile(held, sets);
    await vi.waitFor(() => {
      expect(sentence()).toBe(words);
    });
    expect(held.busy).toBe(false);
  });

  it('refuses cancel and a reopen while a signature is in flight', async () => {
    const held = ready();
    const { sets } = setsFor(held);
    signDevice.mockReturnValue(new Promise(() => undefined));
    tap(held, sets);
    held.sentence = 'notSent';
    cancelSheet(held, sets);
    await beginWhile(held, sets);
    expect(held.busy).toBe(true);
    expect(held.machine?.phase).toBe('signing');
    expect(sheetLocked(held.machine, 'notSent', held.busy)).toBe(true);
    expect(sheetLocked(held.machine, null, false)).toBe(true);
    expect(sheetLocked(showSheet('trade', permit(), 'none'), 'notSent', false)).toBe(false);
  });

  it('still cancels a sheet that is waiting on the person', () => {
    const held = ready();
    const { sets } = setsFor(held);
    held.sentence = 'notSent';
    cancelSheet(held, sets);
    expect(held.machine).toBeNull();
  });

  it('locks the hook from the bag while a signature is in flight', () => {
    const hook = readFileSync(new URL('../spend/offer-hook.ts', import.meta.url), 'utf8');
    expect(hook).toContain('cancelSheet(');
    expect(hook).toContain('sheetLocked(machine, sentence, bag.current.busy)');
    const actions = readFileSync(new URL('../spend/offer-actions.ts', import.meta.url), 'utf8');
    const broadcast = actions.slice(
      actions.indexOf('async function broadcast'),
      actions.indexOf('async function payGate'),
    );
    expect(broadcast).not.toContain('held.deps');
    expect(broadcast).not.toContain('held.chain');
    expect(broadcast).not.toContain('held.stored');
    expect(broadcast).not.toContain('held.pay');
    expect(broadcast).not.toContain('held.userId');
    expect(broadcast).not.toContain('pinnedTarget(held)');
    expect(actions).toContain('pinnedTarget(held)');
  });
});

async function beginWhile(held: Bag, sets: OfferSets): Promise<void> {
  const { begin } = await import('../spend/offer-actions');
  await begin(held, sets);
}
