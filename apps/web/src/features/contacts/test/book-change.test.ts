import { signBytes } from '@solana/kit';
import { buildSignedMessage, type AddressBookChange } from '@voxsol/solana/message';
import { describe, expect, it, vi } from 'vitest';
import { ok, SIGNED_OUT, tooManyRequests, type ApiOutcome } from '@/features/auth/api-outcome';
import type { MessageSignature, Signed } from '@/features/signing/sign-steps';
import { prepareChange, runBookChange, type PreparedChange } from '../book-change';
import type { ChangeAnswer } from '../contacts-api';
import { BookChangeRequest } from '../contract';
import { verifyBook } from '../verify-book';
import { addressOf, memoryMap, throwawayWallet, type TestWallet } from './helpers';

const MUMMY = { name: 'Mummy', address: addressOf(7) };
const PAPA = { name: 'Papa', address: addressOf(8) };
const NOW = new Date('2026-12-07T10:15:30.000Z');
const entry = (contact: typeof MUMMY) => ({ ...contact, setAside: null });

function setup(wallet: TestWallet, answer: ApiOutcome<ChangeAnswer>) {
  const steps: string[] = [];
  const sign = vi.fn(async (change: AddressBookChange): Promise<Signed<MessageSignature>> => {
    steps.push('sign');
    const built = buildSignedMessage(change);
    if (!built.ok) throw new Error(built.problem);
    const signature = Uint8Array.from(await signBytes(wallet.keys.privateKey, built.value));
    return { ok: true, value: { bytes: built.value, signature }, timing: { mfaMs: 1, signMs: 1 } };
  });
  const save = vi.fn<(request: BookChangeRequest) => Promise<ApiOutcome<ChangeAnswer>>>(() => {
    steps.push('save');
    return Promise.resolve(answer);
  });
  const remember = vi.fn();
  const deps = {
    sign,
    save,
    onSigned: () => steps.push('signed'),
    remember,
    now: () => NOW,
  };
  return { deps, steps, save, remember };
}

async function prepared(edit: Parameters<typeof prepareChange>[1], entries = [entry(PAPA)]) {
  const change = await prepareChange({ entries, change: 4 }, edit);
  if (change === null) throw new Error('does not apply');
  return change;
}

describe('prepareChange', () => {
  it('numbers the change after the book’s latest and hashes the book after it', async () => {
    const change = await prepared({ action: 'add', ...MUMMY });
    expect(change).toMatchObject({ action: 'add', name: 'Mummy', change: 5 });
    expect(change.bookAfter).toMatch(/^[0-9a-f]{64}$/);
  });

  it('prepares nothing that can’t apply', async () => {
    const book = { entries: [entry(MUMMY)], change: 1 };
    expect(
      await prepareChange(book, { action: 'add', name: 'MUMMY', address: PAPA.address }),
    ).toBeNull();
    expect(await prepareChange(book, { action: 'remove', ...PAPA })).toBeNull();
  });
});

describe('runBookChange', () => {
  it('signs, then saves what the server can verify, and remembers the change', async () => {
    const wallet = await throwawayWallet();
    const { deps, steps, save, remember } = setup(wallet, ok('saved'));
    const change: PreparedChange = await prepared({ action: 'add', ...MUMMY });
    expect(await runBookChange(deps, wallet.address, change)).toEqual({ ok: true });
    expect(steps).toEqual(['sign', 'signed', 'save']);
    expect(remember).toHaveBeenCalledWith({ change: 5, bookAfter: change.bookAfter });
    const request = BookChangeRequest.parse(save.mock.calls[0]?.[0]);
    expect(request).toMatchObject({
      action: 'add',
      change: 5,
      wallet: wallet.address,
      signedAt: NOW.toISOString(),
    });
    // What the server stores comes back usable after the browser verifies it again.
    const { signature, ...fields } = request;
    const book = {
      contacts: [PAPA, MUMMY],
      latestChange: { ...fields, signature },
    };
    const state = await verifyBook(book, wallet.address, memoryMap());
    expect(state.status).toBe('usable');
  });

  it('removes with a signed change too', async () => {
    const wallet = await throwawayWallet();
    const { deps, steps } = setup(wallet, ok('saved'));
    const change = await prepared({ action: 'remove', ...PAPA });
    expect(await runBookChange(deps, wallet.address, change)).toEqual({ ok: true });
    expect(steps).toEqual(['sign', 'signed', 'save']);
  });

  it('saves nothing and remembers nothing when signing fails', async () => {
    const wallet = await throwawayWallet();
    const { deps, steps, remember } = setup(wallet, ok('saved'));
    const refused = {
      ...deps,
      sign: () => Promise.resolve({ ok: false, failure: 'mfa_not_enrolled' } as const),
    };
    const change = await prepared({ action: 'add', ...MUMMY });
    expect(await runBookChange(refused, wallet.address, change)).toEqual({
      ok: false,
      step: 'sign',
      failure: 'mfa_not_enrolled',
    });
    expect(steps).toEqual([]);
    expect(remember).not.toHaveBeenCalled();
  });

  it.each([
    [ok<ChangeAnswer>('changed_elsewhere'), 'changed_elsewhere'],
    [tooManyRequests(3), 'slow_down'],
    [SIGNED_OUT, 'unavailable'],
  ] as const)('reports a refused save as %j, and remembers nothing', async (answer, problem) => {
    const wallet = await throwawayWallet();
    const { deps, remember } = setup(wallet, answer);
    const change = await prepared({ action: 'add', ...MUMMY });
    expect(await runBookChange(deps, wallet.address, change)).toEqual({
      ok: false,
      step: 'save',
      problem,
    });
    expect(remember).not.toHaveBeenCalled();
  });
});
