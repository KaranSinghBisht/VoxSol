import { signBytes } from '@solana/kit';
import { confirmSignedTransaction, type CheckedTransaction } from '@voxsol/solana/verify';
import { describe, expect, it } from 'vitest';
import { signMessageSteps, signTransactionSteps } from '../sign-steps';
import { checkedSend, signLikePrivy, throwawayWallet } from './checked-send';
import { FRIEND, contactFor, depsWith, honestSigner } from './signers';

/** Signs the transaction given, as it is, once the passkey has been given. */
const asIs = (checked: CheckedTransaction) => () => Promise.resolve(checked);

const PRIVY_CANCEL = Object.assign(new Error('MFA canceled'), { type: 'client_error' });
const PRIVY_MFA_FAILED = Object.assign(new Error('MFA verification failed, retry.'), {
  type: 'missing_or_invalid_mfa',
});

describe('signMessageSteps', () => {
  it('prompts for MFA, then signs, verifies, and says how long each took', async () => {
    const wallet = await throwawayWallet();
    const { signer, steps } = honestSigner(wallet);
    const result = await signMessageSteps(depsWith(signer), contactFor(wallet.address));
    expect(steps).toEqual(['mfa', 'sign']);
    expect(result.ok && result.timing).toEqual({ mfaMs: 10, signMs: 10 });
    expect(result.ok && result.value.signature).toHaveLength(64);
    expect(result.ok && result.value.bytes[0]).toBe(0xff);
  });

  it('asks nothing of the wallet on a browser that cannot verify signatures', async () => {
    const wallet = await throwawayWallet();
    const { signer, steps } = honestSigner(wallet);
    const result = await signMessageSteps(depsWith(signer, false), contactFor(wallet.address));
    expect(result).toEqual({ ok: false, failure: 'not_supported' });
    expect(steps).toEqual([]);
  });

  it('is wallet_unavailable without an embedded wallet', async () => {
    const wallet = await throwawayWallet();
    expect(await signMessageSteps(depsWith(null), contactFor(wallet.address))).toEqual({
      ok: false,
      failure: 'wallet_unavailable',
    });
  });

  it('never signs a message for another wallet, or one that will not build', async () => {
    const wallet = await throwawayWallet();
    const { signer, steps } = honestSigner(wallet);
    const other = await signMessageSteps(depsWith(signer), contactFor(FRIEND));
    const broken = await signMessageSteps(depsWith(signer), {
      ...contactFor(wallet.address),
      name: 'Mummy\nAddress: x',
    });
    expect([other, broken]).toEqual([
      { ok: false, failure: 'not_checked' },
      { ok: false, failure: 'not_checked' },
    ]);
    expect(steps).toEqual([]);
  });

  it('refuses a signature by another key as changed after signing', async () => {
    const wallet = await throwawayWallet();
    const stranger = await throwawayWallet();
    const { signer } = honestSigner(wallet, {
      signMessage: async (bytes) =>
        Uint8Array.from(await signBytes(stranger.keys.privateKey, bytes)),
    });
    expect(await signMessageSteps(depsWith(signer), contactFor(wallet.address))).toEqual({
      ok: false,
      failure: 'changed_after_signing',
    });
  });

  it('turns a closed MFA prompt into cancelled, and never signs', async () => {
    const wallet = await throwawayWallet();
    const { signer, steps } = honestSigner(wallet, {
      promptMfa: () => Promise.reject(PRIVY_CANCEL),
    });
    expect(await signMessageSteps(depsWith(signer), contactFor(wallet.address))).toEqual({
      ok: false,
      failure: 'cancelled',
    });
    expect(steps).toEqual([]);
  });

  it('turns a failed MFA check during signing into mfa_failed', async () => {
    const wallet = await throwawayWallet();
    const { signer } = honestSigner(wallet, {
      signMessage: () => Promise.reject(PRIVY_MFA_FAILED),
    });
    expect(await signMessageSteps(depsWith(signer), contactFor(wallet.address))).toEqual({
      ok: false,
      failure: 'mfa_failed',
    });
  });
});

describe('signTransactionSteps', () => {
  it('signs a checked send and confirms what Privy returned', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer, steps } = honestSigner(wallet);
    const result = await signTransactionSteps(depsWith(signer), checked, asIs(checked));
    expect(steps).toEqual(['mfa', 'sign']);
    expect(result.ok && result.timing).toEqual({ mfaMs: 10, signMs: 10 });
    expect(result.ok && result.value).not.toBe(checked.transaction.wire);
  });

  it('signs the copy handed over once the passkey has been given', async () => {
    const wallet = await throwawayWallet();
    const [shown, fresh] = [await checkedSend(wallet.address), await checkedSend(wallet.address)];
    const { signer, steps } = honestSigner(wallet);
    const result = await signTransactionSteps(depsWith(signer), shown, () => {
      steps.push('asked');
      return Promise.resolve(fresh);
    });
    expect(steps).toEqual(['mfa', 'asked', 'sign']);
    if (!result.ok) throw new Error(result.failure);
    expect((await confirmSignedTransaction(fresh, result.value)).ok).toBe(true);
    expect((await confirmSignedTransaction(shown, result.value)).ok).toBe(false);
  });

  it('signs nothing when no copy is handed over, or one the check did not pass', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer, steps } = honestSigner(wallet);
    const none = () => Promise.resolve(null);
    const lookalike = () => Promise.resolve(structuredClone<CheckedTransaction>(checked));
    expect(await signTransactionSteps(depsWith(signer), checked, none)).toEqual({
      ok: false,
      failure: 'withheld',
    });
    expect(await signTransactionSteps(depsWith(signer), checked, lookalike)).toEqual({
      ok: false,
      failure: 'not_checked',
    });
    expect(steps).toEqual(['mfa', 'mfa']);
  });

  it('never asks the wallet about an object checkTransaction did not pass', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const lookalike = structuredClone<CheckedTransaction>(checked);
    const { signer, steps } = honestSigner(wallet);
    expect(await signTransactionSteps(depsWith(signer), lookalike, asIs(lookalike))).toEqual({
      ok: false,
      failure: 'not_checked',
    });
    expect(steps).toEqual([]);
  });

  it("never signs another wallet's checked transaction", async () => {
    const wallet = await throwawayWallet();
    const other = await throwawayWallet();
    const checked = await checkedSend(other.address);
    const { signer, steps } = honestSigner(wallet);
    expect(await signTransactionSteps(depsWith(signer), checked, asIs(checked))).toEqual({
      ok: false,
      failure: 'not_checked',
    });
    expect(steps).toEqual([]);
  });

  it('refuses a transaction whose message changed during signing', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer } = honestSigner(wallet, {
      signTransaction: (bytes) =>
        signLikePrivy(bytes, wallet.keys, wallet.address, (transaction) => {
          const messageBytes = Uint8Array.from(transaction.messageBytes);
          messageBytes[messageBytes.length - 1] = (messageBytes.at(-1) ?? 0) ^ 1;
          const changed = messageBytes as unknown as typeof transaction.messageBytes;
          return { ...transaction, messageBytes: changed };
        }),
    });
    expect(await signTransactionSteps(depsWith(signer), checked, asIs(checked))).toEqual({
      ok: false,
      failure: 'changed_after_signing',
    });
  });

  it('refuses a returned signature by another key', async () => {
    const wallet = await throwawayWallet();
    const stranger = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer } = honestSigner(wallet, {
      signTransaction: (bytes) => signLikePrivy(bytes, stranger.keys, wallet.address),
    });
    expect(await signTransactionSteps(depsWith(signer), checked, asIs(checked))).toEqual({
      ok: false,
      failure: 'changed_after_signing',
    });
  });

  it('turns a closed MFA prompt into cancelled before anything is signed', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer, steps } = honestSigner(wallet, {
      promptMfa: () => Promise.reject(PRIVY_CANCEL),
    });
    expect(await signTransactionSteps(depsWith(signer), checked, asIs(checked))).toEqual({
      ok: false,
      failure: 'cancelled',
    });
    expect(steps).toEqual([]);
  });

  it('asks nothing of the wallet on a browser that cannot verify signatures', async () => {
    const wallet = await throwawayWallet();
    const checked = await checkedSend(wallet.address);
    const { signer, steps } = honestSigner(wallet);
    expect(await signTransactionSteps(depsWith(signer, false), checked, asIs(checked))).toEqual({
      ok: false,
      failure: 'not_supported',
    });
    expect(steps).toEqual([]);
  });
});
