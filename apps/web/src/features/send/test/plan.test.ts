import { TOKENS } from '@voxsol/intents/tokens';
import { associatedTokenAddress, mintOf } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { PlanRequest, PlanResponse } from '../contract';
import { planSend } from '../server/plan';
import { BASE_FEE, bytesAddress, TOKEN_ACCOUNT_RENT, tokenAccount } from './chain-fixtures';
import { makeWorld, NOW, PRICES, sendIntent, type World } from './server-world';

async function plan(
  world: World,
  value = '0.05',
  unit: 'token' | 'inr' | 'usd' = 'token',
  token: 'SOL' | 'USDC' = 'SOL',
) {
  const input = PlanRequest.parse(sendIntent(world, { value, unit }, token));
  return planSend(world.user, input, world.deps);
}

function errorOf(result: Awaited<ReturnType<typeof plan>>) {
  return result.ok ? null : result.body;
}

describe('planSend: a SOL send', () => {
  it('stores a pending proposal and answers with the transaction, the facts and the valuation', async () => {
    const world = await makeWorld();
    const result = await plan(world);
    if (!result.ok) throw new Error(result.body.error);
    expect(result.status).toBe(201);
    const response = PlanResponse.parse(result.value);
    expect(response.facts).toEqual({
      token: 'SOL',
      mint: TOKENS.SOL.mint,
      amount: '50000000',
      recipient: world.contact.address,
      opensAccount: false,
      accountDeposit: '0',
      networkFee: String(BASE_FEE),
    });
    // 0.05 SOL at $80 and ₹90 a dollar.
    expect(response.valuation).toEqual({
      currency: 'INR',
      value: '360.00',
      inrPerUsd: 90,
      usdPrices: PRICES.usdPrices,
      pricedAt: new Date(PRICES.pricedAt).toISOString(),
    });
    expect(response.expiresAt).toBe(new Date(NOW + 600_000).toISOString());
    expect(response.warnings).toEqual([]);
    expect(world.store.proposals.get(response.proposalId)?.status).toBe('pending');
  });

  it('writes the proposal, the intent and the simulation, and records the transaction as issued', async () => {
    const world = await makeWorld();
    const result = await plan(world);
    if (!result.ok) throw new Error(result.body.error);
    const [draft] = world.store.drafts;
    expect(draft?.proposal.bounds).toEqual({
      kind: 'send',
      inputMint: TOKENS.SOL.mint,
      inputAmount: '50000000',
      contactId: world.contact.id,
      maxFeeLamports: '1000000',
    });
    expect(draft?.proposal.previewText).toMatch(/^You send 0\.05 SOL \(about ₹360\) to Mummy \(/u);
    expect(draft?.proposal.unsignedTransaction).toBe(result.value.transaction);
    expect(world.store.audit.map((row) => row.kind)).toEqual(['intent', 'simulation']);
    const [issued] = world.store.issued.get(result.value.proposalId) ?? [];
    expect(world.store.audit[1]?.data).toEqual({
      changes: [{ mint: TOKENS.SOL.mint, delta: '-50000000' }],
      feeLamports: String(BASE_FEE),
      messageHash: issued?.messageHash,
    });
    expect(issued?.messageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(world.store.issued.get(result.value.proposalId)).toHaveLength(1);
  });
});

describe('planSend: tokens and amounts in rupees', () => {
  it('says when the recipient has no account for the token yet, and what opening it costs', async () => {
    const world = await makeWorld({ token: 'USDC', amount: 5_000_000n });
    const result = await plan(world, '5', 'token', 'USDC');
    if (!result.ok) throw new Error(result.body.error);
    expect(result.value.facts.opensAccount).toBe(true);
    expect(result.value.facts.accountDeposit).toBe(String(TOKEN_ACCOUNT_RENT));
    expect(result.value.warnings).toEqual(['freeze']);
  });

  it('converts rupees into the token at the stated price, rounded down', async () => {
    // ₹500 at ₹90 a USDC is 5.555555 USDC (5.5555...6 rounded down to the base unit).
    const world = await makeWorld({
      token: 'USDC',
      amount: 5_555_555n,
      recipientHasTokenAccount: true,
    });
    const result = await plan(world, '500', 'inr', 'USDC');
    if (!result.ok) throw new Error(result.body.error);
    expect(result.value.facts.amount).toBe('5555555');
    expect(result.value.facts.opensAccount).toBe(false);
    expect(result.value.valuation.value).toBe('500.00');
  });
});

describe('planSend: refusals about the user and the book', () => {
  it('refuses a user who has not confirmed first use', async () => {
    const world = await makeWorld();
    const user = { ...world.user, onboarded: false };
    const result = await planSend(
      user,
      PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' })),
      world.deps,
    );
    expect(errorOf(result)).toEqual({ error: 'onboarding_required' });
  });

  it('refuses a wallet that is not the stored one, and a user with none', async () => {
    const world = await makeWorld();
    const other = {
      ...sendIntent(world, { value: '0.05', unit: 'token' }),
      wallet: world.contact.address,
    };
    expect(errorOf(await planSend(world.user, PlanRequest.parse(other), world.deps))).toEqual({
      error: 'wrong_wallet',
    });
    const walletless = { ...world.user, wallet: null };
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }));
    expect(errorOf(await planSend(walletless, input, world.deps))).toEqual({
      error: 'wrong_wallet',
    });
  });

  it('refuses when the server book is at another change than the browser verified', async () => {
    const world = await makeWorld();
    const input = PlanRequest.parse({
      ...sendIntent(world, { value: '0.05', unit: 'token' }),
      bookChange: 2,
    });
    expect(errorOf(await planSend(world.user, input, world.deps))).toEqual({
      error: 'book_mismatch',
    });
    expect(world.chain.blockhashes).toBe(0);
  });

  it('refuses a name the book has no live contact for, matching case and look-alikes like the book', async () => {
    const world = await makeWorld();
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }));
    const stranger = { ...input, intent: { ...input.intent, contact: 'Papa' } };
    expect(errorOf(await planSend(world.user, stranger, world.deps))).toEqual({
      error: 'unknown_contact',
    });
    const shouted = { ...input, intent: { ...input.intent, contact: 'MUMMY' } };
    expect((await planSend(world.user, shouted, world.deps)).ok).toBe(true);
  });
});

describe('planSend: screening', () => {
  it('refuses when the user’s own wallet is listed, logging no address', async () => {
    const world = await makeWorld();
    world.listed.add(world.wallet.address);
    expect(errorOf(await plan(world))).toEqual({ error: 'own_wallet_blocked' });
    expect(JSON.stringify(world.logs)).not.toContain(world.wallet.address);
    expect(world.logs[0]?.event).toBe('send.screening_refused');
  });

  it('refuses when the recipient is listed', async () => {
    const world = await makeWorld();
    world.listed.add(world.contact.address);
    expect(errorOf(await plan(world))).toEqual({ error: 'recipient_blocked' });
  });

  it('refuses when the token account the tokens are paid into is listed', async () => {
    const world = await makeWorld({ token: 'USDC', amount: 5_000_000n });
    world.listed.add(await associatedTokenAddress(world.contact.address, mintOf('USDC')));
    expect(errorOf(await plan(world, '5', 'token', 'USDC'))).toEqual({
      error: 'recipient_blocked',
    });
  });

  it('refuses when that token account belongs, on the chain, to someone listed', async () => {
    const options = { token: 'USDC', amount: 5_000_000n, recipientHasTokenAccount: true } as const;
    const world = await makeWorld(options);
    const paidInto = await associatedTokenAddress(world.contact.address, mintOf('USDC'));
    const owner = bytesAddress(9);
    world.scenario.before.set(paidInto, tokenAccount('USDC', owner, 0n));
    world.listed.add(owner);
    expect(errorOf(await plan(world, '5', 'token', 'USDC'))).toEqual({
      error: 'recipient_blocked',
    });
    expect(JSON.stringify(world.logs)).not.toContain(owner);
  });

  it('refuses with its own reason when screening cannot say: no list, or a list too old', async () => {
    const world = await makeWorld();
    world.sanctions = { ok: false, reason: 'no_list' };
    expect(errorOf(await plan(world))).toEqual({ error: 'screening_unavailable' });
    const list = {
      publishedOn: '2026-12-01',
      fetchedAt: NOW - 73 * 3_600_000,
      recordCount: 18_000,
      digitalCurrencyAddressCount: 800,
      solanaAddresses: [],
    };
    world.sanctions = { ok: true, list };
    expect(errorOf(await plan(world))).toEqual({ error: 'screening_unavailable' });
  });
});
