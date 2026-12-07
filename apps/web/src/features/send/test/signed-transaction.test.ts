import {
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  signBytes,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { BLOCKHASH_MARGIN, issuedFor } from '../server/submit';
import { readSignedTransaction } from '../server/signed-transaction';
import { signWire, throwawayWallet } from './chain-fixtures';
import { planned } from './planned';
import { makeWorld } from './server-world';

function decoded(wire: string) {
  return getTransactionDecoder().decode(getBase64Encoder().encode(wire));
}

describe('readSignedTransaction', () => {
  it('reads the wallet’s signature and the message hash the issue was recorded under', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const signed = await signWire(plan.transaction, world.wallet);
    const read = await readSignedTransaction(signed, world.wallet.address);
    if (!read.ok) throw new Error(read.error);
    expect(read.value.signature).toBe(getSignatureFromTransaction(decoded(signed)));
    expect(read.value.messageHash).toBe(world.store.issued.get(plan.proposalId)?.[0]?.messageHash);
  });

  it('refuses bytes that are no transaction, and one another wallet pays for', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    expect(await readSignedTransaction('AAAA', world.wallet.address)).toEqual({
      ok: false,
      error: 'transaction_mismatch',
    });
    const other = await throwawayWallet();
    const signed = await signWire(plan.transaction, world.wallet);
    expect(await readSignedTransaction(signed, other.address)).toEqual({
      ok: false,
      error: 'transaction_mismatch',
    });
  });

  it('refuses an empty slot, and a signature by another key over the same message', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    expect(await readSignedTransaction(plan.transaction, world.wallet.address)).toEqual({
      ok: false,
      error: 'signature_invalid',
    });
    const transaction = decoded(plan.transaction);
    const stranger = await throwawayWallet();
    const forged = {
      ...transaction,
      signatures: {
        [world.wallet.address]: await signBytes(stranger.keys.privateKey, transaction.messageBytes),
      },
    };
    const wire = getBase64EncodedWireTransaction(forged);
    expect(await readSignedTransaction(wire, world.wallet.address)).toEqual({
      ok: false,
      error: 'signature_invalid',
    });
  });
});

describe('issuedFor', () => {
  async function setup() {
    const world = await makeWorld();
    const plan = await planned(world);
    const signed = await signWire(plan.transaction, world.wallet);
    const read = await readSignedTransaction(signed, world.wallet.address);
    if (!read.ok) throw new Error(read.error);
    const issued = world.store.issued.get(plan.proposalId)?.[0];
    if (issued === undefined) throw new Error('nothing issued');
    return { world, plan, read: read.value, issued };
  }

  it('finds the issued transaction by its message hash while its blockhash has time', async () => {
    const { world, plan, read, issued } = await setup();
    world.chain.heights.confirmed = issued.lastValidBlockHeight - BLOCKHASH_MARGIN - 1n;
    const found = await issuedFor(world.deps, world.user.id, plan.proposalId, read);
    expect(found).toEqual(issued);
  });

  it('says the blockhash expired at the margin, not one block before it', async () => {
    const { world, plan, read, issued } = await setup();
    world.chain.heights.confirmed = issued.lastValidBlockHeight - BLOCKHASH_MARGIN;
    expect(await issuedFor(world.deps, world.user.id, plan.proposalId, read)).toBe(
      'blockhash_expired',
    );
  });

  it('refuses a message hash this proposal was never issued', async () => {
    const { world, plan, read } = await setup();
    const other = { ...read, messageHash: 'ab'.repeat(32) };
    expect(await issuedFor(world.deps, world.user.id, plan.proposalId, other)).toBe(
      'transaction_mismatch',
    );
  });
});
