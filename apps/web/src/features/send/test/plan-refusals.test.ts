import { describe, expect, it } from 'vitest';
import { PlanRequest } from '../contract';
import { planSend } from '../server/plan';
import { BASE_FEE, ONE_SOL, tokenAccount } from './chain-fixtures';
import { makeWorld, PRICES, sendIntent, type World } from './server-world';

type Unit = 'token' | 'inr' | 'usd';

async function errorOf(
  world: World,
  value: string,
  unit: Unit = 'token',
  token: 'SOL' | 'USDC' = 'SOL',
) {
  const input = PlanRequest.parse(sendIntent(world, { value, unit }, token));
  const result = await planSend(world.user, input, world.deps);
  return result.ok ? null : result.body;
}

describe('planSend: the value and the beta cap', () => {
  it('refuses a send over ₹10,000 with its value in rupees', async () => {
    // 1.5 SOL at ₹7,200 is ₹10,800.
    const world = await makeWorld({ amount: 1_500_000_000n, walletSol: 3n * ONE_SOL });
    expect(await errorOf(world, '1.5')).toEqual({ error: 'over_cap', valueInr: '10800.00' });
  });

  it('lets exactly ₹10,000 through', async () => {
    // ₹10,000 typed in rupees, in USDC at ₹90: 111.111111 USDC.
    const world = await makeWorld({
      token: 'USDC',
      amount: 111_111_111n,
      recipientHasTokenAccount: true,
    });
    expect(await errorOf(world, '10000', 'inr', 'USDC')).toBeNull();
  });

  it('refuses when there is no price, the rate is missing, or the price source fails', async () => {
    const world = await makeWorld();
    world.prices = { ...PRICES, usdPrices: { ...PRICES.usdPrices, SOL: null } };
    expect(await errorOf(world, '0.05')).toEqual({ error: 'value_unknown' });
    world.prices = { ...PRICES, inrPerUsd: null };
    expect(await errorOf(world, '0.05')).toEqual({ error: 'value_unknown' });
    world.prices = 'throws';
    expect(await errorOf(world, '0.05')).toEqual({ error: 'value_unknown' });
    expect(world.logs.map((line) => line.event)).toContain('send.prices_unavailable');
  });

  it('refuses a price outside its band rather than trust a broken feed', async () => {
    const world = await makeWorld();
    world.prices = { ...PRICES, usdPrices: { ...PRICES.usdPrices, SOL: 0.5 } };
    expect(await errorOf(world, '0.05')).toEqual({ error: 'value_unknown' });
  });

  it('refuses an amount finer than one base unit, and rupees finer than a paisa', async () => {
    const world = await makeWorld();
    expect(await errorOf(world, '0.0000000001')).toEqual({ error: 'amount_invalid' });
    const usdc = await makeWorld({ token: 'USDC', amount: 1_000_000n });
    expect(await errorOf(usdc, '1.005', 'inr', 'USDC')).toEqual({ error: 'amount_invalid' });
  });

  it('refuses SOL in rupees or dollars: SOL is sent by its own amount', async () => {
    const world = await makeWorld();
    expect(await errorOf(world, '500', 'inr')).toEqual({ error: 'token_amount_required' });
    expect(await errorOf(world, '5', 'usd')).toEqual({ error: 'token_amount_required' });
  });
});

describe('planSend: the wallet’s funds', () => {
  it('keeps the 0.005 SOL reserve and says how much SOL can go', async () => {
    const world = await makeWorld({ amount: 98_000_000n, walletSol: 100_000_000n });
    expect(await errorOf(world, '0.098')).toEqual({ error: 'sol_reserve', maxSol: '0.095' });
  });

  it('says plainly when no SOL above the reserve can go', async () => {
    const world = await makeWorld({ amount: 1_000_000n, walletSol: 4_000_000n });
    expect(await errorOf(world, '0.001')).toEqual({ error: 'sol_reserve' });
  });

  it('refuses a token send the wallet cannot pay the fee for', async () => {
    const world = await makeWorld({
      token: 'USDC',
      amount: 1_000_000n,
      walletSol: BASE_FEE - 1n,
      recipientHasTokenAccount: true,
    });
    expect(await errorOf(world, '1', 'token', 'USDC')).toEqual({ error: 'fee_short' });
  });

  it('refuses more of a token than the wallet holds', async () => {
    const world = await makeWorld({ token: 'USDC', amount: 5_000_000n, walletTokens: 4_999_999n });
    expect(await errorOf(world, '5', 'token', 'USDC')).toEqual({ error: 'insufficient_balance' });
  });
});

describe('planSend: the recipient and the chain', () => {
  it('refuses a recipient that is a token account, not a wallet', async () => {
    const world = await makeWorld();
    world.chain.rpc.getAccounts = (addresses) =>
      Promise.resolve({
        slot: 100n,
        accounts: addresses.map((each) =>
          each === world.contact.address ? tokenAccount('USDC', world.wallet.address, 1n) : null,
        ),
      });
    expect(await errorOf(world, '0.05')).toEqual({ error: 'recipient_invalid' });
  });

  it('refuses when the simulation fails', async () => {
    const world = await makeWorld();
    world.chain.rpc.failNextSimulation();
    expect(await errorOf(world, '0.05')).toEqual({ error: 'simulation_failed' });
  });

  it('answers chain_unavailable when the RPC is down, logging the class name only', async () => {
    const world = await makeWorld();
    world.chain.rpc.breakDown();
    expect(await errorOf(world, '0.05')).toEqual({ error: 'chain_unavailable' });
    expect(world.logs).toEqual([
      { event: 'send.chain_unavailable', fields: { step: 'plan', error: 'Error' } },
    ]);
  });

  it('refuses a transaction its own check refuses: the simulation pays someone else', async () => {
    const { address: elsewhere } = await (await import('./chain-fixtures')).throwawayWallet();
    const world = await makeWorld({ paidTo: elsewhere });
    expect(await errorOf(world, '0.05')).toEqual({ error: 'check_refused' });
    expect(world.logs[0]).toEqual({
      event: 'send.server_check_refused',
      fields: { reason: 'wrong_recipient' },
    });
    expect(world.store.drafts).toHaveLength(0);
  });
});

describe('planSend: the database', () => {
  it('passes on the limits of 3 pending and 10 an hour', async () => {
    const world = await makeWorld();
    world.store.refuseSave = 'too_many_pending';
    expect(await errorOf(world, '0.05')).toEqual({ error: 'too_many_pending' });
    world.store.refuseSave = 'too_many_this_hour';
    expect(await errorOf(world, '0.05')).toEqual({ error: 'too_many_this_hour' });
  });

  it('says the contact changed when the database no longer has it', async () => {
    const world = await makeWorld();
    world.store.refuseSave = 'contact_gone';
    expect(await errorOf(world, '0.05')).toEqual({ error: 'contact_changed' });
  });

  it('answers unavailable when the database is down', async () => {
    const world = await makeWorld();
    world.store.broken = true;
    expect(await errorOf(world, '0.05')).toEqual({ error: 'unavailable' });
    expect(world.logs[0]?.event).toBe('send.unavailable');
  });
});
