import type { CheckedTransaction } from '@voxsol/solana/verify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signMessageSteps, signTransactionSteps, STEP_DEADLINE_MS } from '../sign-steps';
import { checkedSend, throwawayWallet } from './checked-send';
import { contactFor, depsWith, honestSigner } from './signers';

/** Signs the transaction given, as it is, once the passkey has been given. */
const asIs = (checked: CheckedTransaction) => () => Promise.resolve(checked);

/** What Privy 3.52.1's promptMfa does when its wallet iframe isn't ready: never settles. */
const never = () => new Promise<never>(() => undefined);

afterEach(() => {
  vi.useRealTimers();
});

describe('signing needs an enrolled passkey or authenticator app', () => {
  it('refuses a message before the wallet is asked anything', async () => {
    const wallet = await throwawayWallet();
    const { signer, steps } = honestSigner(wallet, { mfaEnrolled: false });
    expect(await signMessageSteps(depsWith(signer), contactFor(wallet.address))).toEqual({
      ok: false,
      failure: 'mfa_not_enrolled',
    });
    expect(steps).toEqual([]);
  });

  it('refuses a checked transaction before the wallet is asked anything', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer, steps } = honestSigner(wallet, { mfaEnrolled: false });
    expect(await signTransactionSteps(depsWith(signer), checked, asIs(checked))).toEqual({
      ok: false,
      failure: 'mfa_not_enrolled',
    });
    expect(steps).toEqual([]);
  });
});

describe('each signing step has a deadline', () => {
  it('gives up on an MFA prompt that never settles, closes it, and never signs', async () => {
    vi.useFakeTimers();
    const wallet = await throwawayWallet();
    const { signer, steps } = honestSigner(wallet, { promptMfa: never });
    const result = signMessageSteps(depsWith(signer), contactFor(wallet.address));
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS);
    expect(await result).toEqual({ ok: false, failure: 'timed_out' });
    expect(signer.cancelMfa).toHaveBeenCalledOnce();
    expect(steps).toEqual([]);
  });

  it('gives up on a signature that never comes back, exactly at the deadline', async () => {
    vi.useFakeTimers();
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer } = honestSigner(wallet, { signTransaction: never });
    let settled: unknown = 'pending';
    void signTransactionSteps(depsWith(signer), checked, asIs(checked)).then((result) => {
      settled = result;
    });
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS - 1);
    expect(settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual({ ok: false, failure: 'timed_out' });
    expect(signer.cancelMfa).not.toHaveBeenCalled();
  });

  it('waits the whole deadline for the signature too: one just before it is used', async () => {
    vi.useFakeTimers();
    const wallet = await throwawayWallet();
    const { signer } = honestSigner(wallet);
    const realSign = signer.signMessage;
    const slowSign = (bytes: Uint8Array) =>
      new Promise<Uint8Array>((resolve) => {
        setTimeout(() => {
          resolve(realSign(bytes));
        }, STEP_DEADLINE_MS - 1);
      });
    const slow = honestSigner(wallet, { signMessage: slowSign }).signer;
    const result = signMessageSteps(depsWith(slow), contactFor(wallet.address));
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS - 1);
    vi.useRealTimers();
    expect((await result).ok).toBe(true);
  });

  it('waits the whole deadline: a prompt settling just before it still signs', async () => {
    vi.useFakeTimers();
    const wallet = await throwawayWallet();
    const slow = () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, STEP_DEADLINE_MS - 1);
      });
    const { signer } = honestSigner(wallet, { promptMfa: slow });
    const result = signMessageSteps(depsWith(signer), contactFor(wallet.address));
    await vi.advanceTimersByTimeAsync(STEP_DEADLINE_MS - 1);
    vi.useRealTimers();
    expect((await result).ok).toBe(true);
  });
});
