import {
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
} from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { ClaimOutcome } from '../server/deps';
import { submitSend } from '../server/submit';
import { buildSolTransfer } from '@voxsol/solana/send';
import { BASE_FEE, bytesAddress, signWire } from './chain-fixtures';
import { planned, plannedAndSigned } from './planned';
import { HEIGHT, LIFETIME, makeWorld, NOW } from './server-world';

function signatureOf(wire: string): string {
  return getSignatureFromTransaction(
    getTransactionDecoder().decode(getBase64Encoder().encode(wire)),
  );
}

describe('submitSend: the transaction it issued, signed by the wallet', () => {
  it('claims the proposal, sends once, and records the approval, signature and ledger entry', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    const signature = signatureOf(signed);
    expect(result).toEqual({
      ok: true,
      status: 200,
      value: { status: 'submitted', signature, failure: null },
    });
    expect(world.chain.sent).toEqual([signed]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('submitted');
    expect(world.store.audit.map((row) => row.kind)).toEqual([
      'intent',
      'simulation',
      'approval',
      'signature',
    ]);
    expect(world.store.audit[2]?.data).toEqual({
      method: 'passkey',
      inputMint: TOKENS.SOL.mint,
      inputAmount: '50000000',
      outputMint: null,
      minOutputAmount: null,
      recipientAddress: world.contact.address,
      maxFeeLamports: '1000000',
    });
    expect(world.store.ledger[0]?.entry).toEqual({
      signature,
      kind: 'send',
      proposalId: plan.proposalId,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: String(BASE_FEE),
      valuation: { currency: 'INR', usdRate: '90' },
      movements: [
        {
          direction: 'out',
          mint: TOKENS.SOL.mint,
          amount: '50000000',
          usdPrice: '80',
          fiatValue: '360.00',
        },
      ],
    });
  });

  it('refuses while another action of the user’s, such as a swap, is on its way', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    world.store.otherActionInFlight = true;
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result).toEqual({ ok: false, body: { error: 'send_in_flight' } });
    expect(world.chain.sent).toEqual([]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
  });

  it('sends nothing on a second submit, at the same moment or later, and reports the send', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    const submit = () =>
      submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps);
    const [first, second] = await Promise.all([submit(), submit()]);
    const later = await submit();
    expect(world.chain.sent).toHaveLength(1);
    const expected = {
      ok: true,
      status: 200,
      value: { status: 'submitted', signature: signatureOf(signed), failure: null },
    };
    expect([first, second, later]).toEqual([expected, expected, expected]);
    expect(world.store.ledger).toHaveLength(1);
  });

  it('reports a rejection by the RPC as failed, with nothing sent, and settles the ledger', async () => {
    const world = await makeWorld();
    world.chain.sendOutcome = 'rejected';
    const { plan, signed } = await plannedAndSigned(world);
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result.ok && result.value).toEqual({
      status: 'failed',
      signature: signatureOf(signed),
      failure: 'rejected',
    });
    expect(world.store.ledger[0]?.status).toBe('failed');
    expect(world.store.proposals.get(plan.proposalId)?.failureCode).toBe('rejected');
  });

  it('calls a send whose outcome the RPC left unclear submitted, for the status to settle', async () => {
    const world = await makeWorld();
    world.chain.sendOutcome = 'throws';
    const { plan, signed } = await plannedAndSigned(world);
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result.ok && result.value.status).toBe('submitted');
    expect(world.logs.map((line) => line.event)).toEqual(['send.send_unknown']);
  });
});

describe('submitSend: refusals', () => {
  it('refuses a transaction it did not issue for this proposal, even signed by the wallet', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const doubled = buildSolTransfer({
      wallet: world.wallet.address,
      recipient: world.contact.address,
      recipientAccount: null,
      amount: 100_000_000n,
      lifetime: { blockhash: bytesAddress(101), lastValidBlockHeight: HEIGHT + LIFETIME },
      computeUnitPrice: 0n,
    });
    if (!doubled.ok) throw new Error(doubled.reason);
    const signed = await signWire(doubled.value.wire, world.wallet);
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result).toEqual({ ok: false, body: { error: 'transaction_mismatch' } });
    expect(world.chain.sent).toHaveLength(0);
  });

  it('refuses a transaction another wallet pays for', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const other = await makeWorld();
    const foreign = await signWire((await planned(other)).transaction, other.wallet);
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: foreign },
      world.deps,
    );
    expect(result).toEqual({ ok: false, body: { error: 'transaction_mismatch' } });
  });

  it('refuses a transaction missing the wallet’s signature, or signed by another key', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const unsigned = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: plan.transaction },
      world.deps,
    );
    expect(unsigned).toEqual({ ok: false, body: { error: 'signature_invalid' } });
    const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(plan.transaction));
    const forged = {
      ...transaction,
      signatures: { [world.wallet.address]: new Uint8Array(64).fill(1) },
    };
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: getBase64EncodedWireTransaction(forged as typeof transaction) },
      world.deps,
    );
    expect(result).toEqual({ ok: false, body: { error: 'signature_invalid' } });
    expect(world.chain.sent).toHaveLength(0);
  });

  it('asks for a fresh transaction when the blockhash is about to expire', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    world.chain.heights.confirmed = HEIGHT + LIFETIME - 10n;
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result).toEqual({ ok: false, body: { error: 'blockhash_expired' } });
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
  });

  it('refuses after the 10 minutes, a cancelled proposal, and one that is not the user’s', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    world.now = NOW + 600_000;
    expect(
      await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps),
    ).toEqual({
      ok: false,
      body: { error: 'expired' },
    });
    world.now = NOW;
    await world.store.cancel(world.user.id, plan.proposalId);
    expect(
      await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps),
    ).toEqual({
      ok: false,
      body: { error: 'not_pending' },
    });
    const stranger = { ...world.user, id: 'b0b00000-0000-4000-8000-000000000002' };
    expect(
      await submitSend(stranger, plan.proposalId, { transaction: signed }, world.deps),
    ).toEqual({
      ok: false,
      body: { error: 'proposal_not_found' },
    });
    expect(world.chain.sent).toHaveLength(0);
  });

  it('sends nothing when the database, by its own clock, says the send may not be claimed', async () => {
    const answers = { expired: 'expired', not_claimable: 'not_pending' } as const;
    for (const outcome of ['expired', 'not_claimable'] as const) {
      const world = await makeWorld();
      const { plan, signed } = await plannedAndSigned(world);
      world.store.claim = () => Promise.resolve({ outcome } as ClaimOutcome);
      const result = await submitSend(
        world.user,
        plan.proposalId,
        { transaction: signed },
        world.deps,
      );
      expect(result.ok ? null : result.body).toEqual({ error: answers[outcome] });
      expect(world.chain.sent).toHaveLength(0);
    }
  });

  it('refuses a person whose wallet is gone, or who has not agreed to the terms', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    const submit = (user: typeof world.user) =>
      submitSend(user, plan.proposalId, { transaction: signed }, world.deps);
    const walletless = await submit({ ...world.user, wallet: null });
    expect(walletless).toEqual({ ok: false, body: { error: 'wrong_wallet' } });
    const stranger = await submit({ ...world.user, onboarded: false });
    expect(stranger).toEqual({ ok: false, body: { error: 'onboarding_required' } });
    expect(world.chain.sent).toHaveLength(0);
  });

  it('never tries to claim a send that is over', async () => {
    const world = await makeWorld();
    const { plan, signed } = await plannedAndSigned(world);
    world.store.claim = () => Promise.reject(new Error('claimed a send that is over'));
    world.now = NOW + 600_000;
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result.ok ? null : result.body).toEqual({ error: 'expired' });
  });
});
