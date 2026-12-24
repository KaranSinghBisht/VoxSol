import {
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  signBytes,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { signWire, throwawayWallet } from '@/features/send/test/chain-fixtures';
import { planned } from '@/features/send/test/planned';
import { makeWorld } from '@/features/send/test/server-world';
import { readSignedSwap } from '../server/signed-swap';
import { swapWire } from './swap-fixtures';
import { signedBy } from './swap-world';

const MISMATCH = { ok: false, error: 'transaction_mismatch' };
const INVALID = { ok: false, error: 'signature_invalid' };

const decoded = (wire: string) => getTransactionDecoder().decode(getBase64Encoder().encode(wire));

describe('readSignedSwap', () => {
  it('reads the wallet’s own signature, whoever pays the fee', async () => {
    const wallet = await throwawayWallet();
    for (const payer of ['wallet', 'jupiter'] as const) {
      const wire = await swapWire({ wallet: wallet.address, payer });
      const read = await readSignedSwap(await signedBy({ wallet }, wire), wallet.address);
      expect(read.ok && read.value.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
      expect(read.ok && read.value.messageHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('refuses bytes that are no transaction, and one the wallet has no place to sign', async () => {
    const wallet = await throwawayWallet();
    const other = await throwawayWallet();
    expect(await readSignedSwap('AAAA', wallet.address)).toEqual(MISMATCH);
    const theirs = await signedBy({ wallet: other }, await swapWire({ wallet: other.address }));
    expect(await readSignedSwap(theirs, wallet.address)).toEqual(MISMATCH);
  });

  it('refuses one that only names the wallet, as a payment to it does', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const signed = await signWire(plan.transaction, world.wallet);
    // The contact is in the transaction, but it isn't asked to sign it.
    expect(await readSignedSwap(signed, world.contact.address)).toEqual(MISMATCH);
  });

  it('refuses an empty slot, and another key’s signature in it', async () => {
    const wallet = await throwawayWallet();
    const wire = await swapWire({ wallet: wallet.address, payer: 'jupiter' });
    expect(await readSignedSwap(wire, wallet.address)).toEqual(INVALID);
    const transaction = decoded(wire);
    const stranger = await throwawayWallet();
    const forged = getBase64EncodedWireTransaction({
      ...transaction,
      signatures: {
        ...transaction.signatures,
        [wallet.address]: await signBytes(stranger.keys.privateKey, transaction.messageBytes),
      },
    });
    expect(await readSignedSwap(forged, wallet.address)).toEqual(INVALID);
  });
});
