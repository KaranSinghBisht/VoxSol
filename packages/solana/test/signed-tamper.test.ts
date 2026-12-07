import {
  generateKeyPair,
  getAddressFromPublicKey,
  getBase64Encoder,
  signBytes,
  type Address,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { buildSolTransfer } from '../src/send/index';
import { checkTransaction, confirmSignedTransaction } from '../src/verify/index';
import { ONE_SOL } from './helpers/accounts';
import { blockhashOf, chainRpc, fund, newChain } from './helpers/litesvm';
import { NO_TABLES, addressOf, base64, wireBytes } from './helpers/transactions';

const FRIEND = addressOf(12);

/** The message bytes of a one-signature wire transaction. */
function messageOf(wire: string): Uint8Array {
  return Uint8Array.from(getBase64Encoder().encode(wire)).slice(1 + 64);
}

/** Tries to change every field reachable from `value`; typed arrays are overwritten in place. */
function tamperWithEverything(value: unknown, replacement: Uint8Array, seen = new Set<unknown>()) {
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (value instanceof Uint8Array) {
    value.set(replacement.subarray(0, value.length));
    return;
  }
  for (const key of Reflect.ownKeys(value)) {
    const field: unknown = Reflect.get(value, key);
    tamperWithEverything(field, replacement, seen);
    Reflect.set(value, key, typeof field === 'string' ? 'tampered' : field);
  }
}

describe('confirmSignedTransaction after the checked object is tampered with', () => {
  it('refuses a transaction signed over other bytes, and still passes the checked one', async () => {
    // A throwaway key made for the test: never anyone's wallet.
    const keys = await generateKeyPair();
    const wallet: Address = await getAddressFromPublicKey(keys.publicKey);
    const svm = newChain();
    fund(svm, wallet, ONE_SOL);
    const sendOf = (amount: bigint) => {
      const send = buildSolTransfer({
        wallet,
        recipient: FRIEND,
        recipientAccount: null,
        amount,
        lifetime: blockhashOf(svm),
        computeUnitPrice: 0n,
      });
      if (!send.ok) throw new Error(send.reason);
      return send.value;
    };
    const small = sendOf(1_000_000n);
    const approval = {
      kind: 'send' as const,
      wallet,
      token: 'SOL' as const,
      amount: 1_000_000n,
      recipient: FRIEND,
      maxNetworkFee: small.networkFee,
      accountDeposit: 0n,
    };
    const checked = await checkTransaction(small.wire, approval, {
      loadLookupTables: NO_TABLES,
      rpc: chainRpc(svm),
    });
    if (!checked.ok) throw new Error(checked.reason);
    const checkedMessage = messageOf(small.wire);
    // The same transfer for 0.9 SOL: same length, another amount.
    const bigMessage = messageOf(sendOf(900_000_000n).wire);
    expect(bigMessage).toHaveLength(checkedMessage.length);

    tamperWithEverything(checked.value, bigMessage);
    expect(Object.isFrozen(checked.value.transaction)).toBe(true);
    expect(checked.value.transaction.messageBytes).toEqual(bigMessage);

    const signedOver = async (message: Uint8Array) =>
      base64(wireBytes([await signBytes(keys.privateKey, message)], message));
    expect(await confirmSignedTransaction(checked.value, await signedOver(bigMessage))).toEqual({
      ok: false,
      reason: 'signed_message_changed',
    });
    expect(await confirmSignedTransaction(checked.value, await signedOver(checkedMessage))).toEqual(
      {
        ok: true,
        value: null,
      },
    );
  });
});
