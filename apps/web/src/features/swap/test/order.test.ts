import {
  JUPITER_ERROR_CODES,
  JupiterError,
  NOT_BUILDABLE_REASONS,
  type Order,
} from '@voxsol/solana/jupiter';
import { describe, expect, it } from 'vitest';
import type { LogValue } from '@/observability/server-log';
import { payerOf, quoteSwap, type SwapSpec } from '../server/order';
import { AMOUNT } from './swap-fixtures';
import { makeSwapWorld } from './swap-world';

/** What the swap routes answer when Jupiter's client throws `error`, and what they log. */
async function refused(error: Error) {
  const logs: [string, Readonly<Record<string, LogValue>>][] = [];
  const world = await makeSwapWorld();
  const spec: SwapSpec = {
    wallet: world.wallet.address,
    from: 'USDC',
    to: 'USDT',
    amount: AMOUNT,
  };
  const jupiter = { ...world.jupiter.client, order: () => Promise.reject(error) };
  const answered = await quoteSwap(
    { jupiter, log: (event, fields = {}) => void logs.push([event, fields]) },
    spec,
  );
  return { answer: answered.ok ? 'an order' : answered.body, logs };
}

describe('Jupiter’s refusals in the app’s own words', () => {
  it('each code as its own answer, an outage by default', async () => {
    const answers = await Promise.all(
      JUPITER_ERROR_CODES.map(async (code) => {
        const { answer } = await refused(new JupiterError(code));
        return [code, typeof answer === 'string' ? answer : answer.error];
      }),
    );
    expect(Object.fromEntries(answers)).toEqual({
      invalid_request: 'quote_unavailable',
      mint_not_allowed: 'order_unsupported',
      rate_limited: 'rate_limited',
      timeout: 'quote_unavailable',
      network: 'quote_unavailable',
      unauthorized: 'quote_unavailable',
      status: 'quote_unavailable',
      body: 'quote_unavailable',
      shape: 'quote_unavailable',
      response_mismatch: 'check_refused',
      slippage_too_high: 'check_refused',
      integrator_fee: 'check_refused',
      unexplained_fee: 'check_refused',
      fee_unreadable: 'check_refused',
      fee_too_high: 'fee_too_high',
      no_transaction: 'no_route',
      not_buildable: 'no_route',
      transaction_unreadable: 'check_refused',
      unexpected_signer: 'order_unsupported',
      expiry_unreadable: 'order_unsupported',
      tip_present: 'quote_unavailable',
      claim_failed: 'quote_unavailable',
      transaction_mismatch: 'quote_unavailable',
      not_signed: 'quote_unavailable',
    });
  });

  it('says when it is the wallet that is short, of the token or of SOL for the fee', async () => {
    const answers = await Promise.all(
      NOT_BUILDABLE_REASONS.map(async (reason) => {
        const { answer } = await refused(new JupiterError('not_buildable', { reason }));
        return [reason, typeof answer === 'string' ? answer : answer.error];
      }),
    );
    expect(Object.fromEntries(answers)).toEqual({
      insufficient_funds: 'insufficient_balance',
      insufficient_sol: 'fee_short',
      below_gasless_minimum: 'no_route',
      missing_token_account: 'no_route',
      quote_unbuildable: 'no_route',
      unknown: 'no_route',
    });
  });

  it('logs the code alone, never what Jupiter said', async () => {
    const { logs } = await refused(new JupiterError('status', { detail: 'HTTP 500' }));
    expect(logs).toEqual([['swap.order_refused', { code: 'status' }]]);
  });

  it('is no answer to a fault of our own: that is thrown on', async () => {
    await expect(refused(new TypeError('a bug'))).rejects.toThrow('a bug');
  });
});

describe('payerOf', () => {
  it('names who pays the network fee: the wallet, Jupiter, or a market maker', async () => {
    const world = await makeSwapWorld();
    const order = await world.jupiter.client.order({
      inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      outputMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      amount: AMOUNT,
      taker: world.wallet.address,
    });
    const paidBy = (payer: string) => {
      const { networkFees } = order.facts;
      const signature = { ...networkFees.signature, payer };
      const facts = { ...order.facts, networkFees: { ...networkFees, signature } };
      return payerOf({ ...order, facts } as Order);
    };
    expect(['taker', 'jupiter_gas_sponsor', 'market_maker'].map(paidBy)).toEqual([
      'wallet',
      'jupiter',
      'market_maker',
    ]);
  });
});
