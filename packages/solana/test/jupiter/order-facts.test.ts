import { describe, expect, it } from 'vitest';
import { JupiterError, parseShape } from '../../src/jupiter/errors';
import { notBuildableReason, summarizeOrder } from '../../src/jupiter/order-facts';
import { OrderResponse } from '../../src/jupiter/order-schema';
import { JUPITER_GAS_SPONSOR } from '../../src/jupiter/order-signers';
import type { SwapRequest } from '../../src/jupiter/pair';
import {
  FOREIGN_MINT,
  FOREIGN_MINT_ORDER,
  GASLESS_ORDER,
  INTEGRATOR_FEE_ORDER,
  MAKER,
  MALFORMED_ORDER,
  MARKET_MAKER_ORDER,
  ROUTED_ORDER,
  ROUTING_FEE_ORDER,
  SOL,
  SOL_TO_USDC,
  STRANGER,
  TAKER,
  UNBUILDABLE_ORDER,
  USDC,
  USDC_TO_USDT,
  USDT,
} from './fixtures';
import { ManualClock, wireTransaction } from './helpers';

const RECEIVED_AT = new ManualClock().now();

function summarize(fixture: unknown, request: SwapRequest = SOL_TO_USDC) {
  return summarizeOrder(parseShape(OrderResponse, fixture), request, RECEIVED_AT);
}

function failure(run: () => unknown): JupiterError {
  try {
    run();
  } catch (error) {
    if (error instanceof JupiterError) return error;
    throw error;
  }
  throw new Error('expected a JupiterError');
}

describe('summarizeOrder: a routed order', () => {
  const { facts, transaction } = summarize(ROUTED_ORDER, USDC_TO_USDT);

  it('states the exact input, the quoted output and the guaranteed minimum as bigints', () => {
    expect(facts.input).toEqual({ mint: USDC, symbol: 'USDC', amount: 25_000_000n });
    expect(facts.output).toEqual({
      mint: USDT,
      symbol: 'USDT',
      quoted: 24_996_512n,
      minimum: 24_994_012n,
    });
  });

  it('names the product for the license label and the router that won', () => {
    expect(facts.engine).toBe('Jupiter Ultra');
    expect(facts.router).toBe('metis');
    expect(facts.mode).toBe('ultra');
    expect(facts.venues).toEqual(['Meteora DLMM']);
  });

  it('has no routing fee on a pair Jupiter charges nothing for', () => {
    expect(facts.routingFee).toBeNull();
  });

  it('says the taker pays the network fee and is the only signer', () => {
    expect(facts.networkFee).toEqual({ gasless: false, payer: 'taker', payerAddress: TAKER });
    expect(facts.signers).toEqual([{ address: TAKER, role: 'taker', alreadySigned: false }]);
    expect(facts.marketMaker).toBeNull();
  });

  it('keeps the request ID, the block height expiry and the transaction to sign', () => {
    expect(facts.requestId).toBe(ROUTED_ORDER.requestId);
    expect(facts.expiry).toEqual({
      lastValidBlockHeight: 389_122_417n,
      expiresAtMs: null,
      receivedAtMs: RECEIVED_AT,
    });
    expect(transaction).toBe(ROUTED_ORDER.transaction);
  });

  it('cannot be changed after the fact', () => {
    expect(Object.isFrozen(facts)).toBe(true);
  });
});

describe('summarizeOrder: a market-maker order with a signature already present', () => {
  const { facts } = summarize(MARKET_MAKER_ORDER);

  it('names the market maker, its address and that it has already signed', () => {
    expect(facts.router).toBe('jupiterz');
    expect(facts.marketMaker).toEqual({ address: MAKER, alreadySigned: true });
    expect(facts.signers).toEqual([
      { address: MAKER, role: 'market_maker', alreadySigned: true },
      { address: TAKER, role: 'taker', alreadySigned: false },
    ]);
  });

  it('is gasless, with the market maker paying the network fee', () => {
    expect(facts.networkFee).toEqual({ gasless: true, payer: 'market_maker', payerAddress: MAKER });
  });

  it('expires at the quote expiry, 35 seconds after receipt', () => {
    expect(facts.expiry.expiresAtMs).toBe(RECEIVED_AT + 35_000);
    expect(facts.expiry.lastValidBlockHeight).toBeNull();
  });

  it('finds the market maker from the fee payer when `maker` is absent, as the docs allow', () => {
    const { facts: withoutMaker } = summarize({ ...MARKET_MAKER_ORDER, maker: undefined });
    expect(withoutMaker.marketMaker).toEqual({ address: MAKER, alreadySigned: true });
  });

  it('is refused without a readable quote expiry', () => {
    expect(failure(() => summarize({ ...MARKET_MAKER_ORDER, expireAt: undefined })).code).toBe(
      'expiry_unreadable',
    );
    expect(failure(() => summarize({ ...MARKET_MAKER_ORDER, expireAt: 'soon' })).code).toBe(
      'expiry_unreadable',
    );
  });
});

describe('summarizeOrder: a gasless order', () => {
  const { facts } = summarize(GASLESS_ORDER);

  it("says Jupiter's sponsor pays the network fee", () => {
    expect(facts.networkFee).toEqual({
      gasless: true,
      payer: 'jupiter_gas_sponsor',
      payerAddress: JUPITER_GAS_SPONSOR,
    });
    expect(facts.signers[0]).toEqual({
      address: JUPITER_GAS_SPONSOR,
      role: 'jupiter_gas_sponsor',
      alreadySigned: false,
    });
  });

  it('shows the total rate, which includes the recouped gas, beside the platform fee', () => {
    expect(facts.routingFee).toEqual({
      mint: SOL,
      symbol: 'SOL',
      amount: 200_000n,
      platformBps: 2,
      totalBps: 12,
    });
  });

  it('is refused when the response calls it gasless but the taker pays', () => {
    const lie = { ...ROUTING_FEE_ORDER, gasless: true };
    expect(failure(() => summarize(lie)).code).toBe('response_mismatch');
  });
});

describe('summarizeOrder: an order with a routing fee', () => {
  const { facts } = summarize(ROUTING_FEE_ORDER);

  it("states Jupiter's fee: mint, amount and rate", () => {
    expect(facts.routingFee).toEqual({
      mint: SOL,
      symbol: 'SOL',
      amount: 200_000n,
      platformBps: 2,
      totalBps: 2,
    });
  });

  it('lists each venue once', () => {
    expect(facts.venues).toEqual(['SolFi', 'Raydium CLMM']);
  });

  it('is refused when a fee is charged but its amount is not stated', () => {
    const noAmount = { ...ROUTING_FEE_ORDER, platformFee: undefined };
    expect(failure(() => summarize(noAmount)).code).toBe('fee_unreadable');
  });

  it('is refused when the fee is in a third mint', () => {
    const third = {
      ...ROUTING_FEE_ORDER,
      feeMint: USDT,
      platformFee: { amount: '1', feeBps: 2, feeMint: USDT },
    };
    expect(failure(() => summarize(third)).code).toBe('fee_unreadable');
  });

  it('is refused when the total rate exceeds the platform fee and nothing is gasless', () => {
    const extra = { ...ROUTING_FEE_ORDER, feeBps: 7 };
    expect(failure(() => summarize(extra)).code).toBe('unexplained_fee');
  });
});

describe('summarizeOrder: an order carrying an integrator fee', () => {
  it('is refused', () => {
    const error = failure(() => summarize(INTEGRATOR_FEE_ORDER));
    expect(error.code).toBe('integrator_fee');
  });

  it('is refused whatever the fee rate says, once a referral account is named', () => {
    const quiet = { ...ROUTING_FEE_ORDER, referralAccount: INTEGRATOR_FEE_ORDER.referralAccount };
    expect(failure(() => summarize(quiet)).code).toBe('integrator_fee');
  });

  it('accepts an empty referral field, which names no account', () => {
    expect(
      summarize({ ...ROUTING_FEE_ORDER, referralAccount: '' }).facts.routingFee,
    ).not.toBeNull();
  });
});

describe('summarizeOrder: a mint outside the beta list', () => {
  it('is refused in the response', () => {
    const error = failure(() => summarize(FOREIGN_MINT_ORDER));
    expect(error.code).toBe('mint_not_allowed');
    expect(error.message).not.toContain(FOREIGN_MINT);
  });

  it('is refused when the answer is for another pair of beta tokens', () => {
    expect(failure(() => summarize(ROUTED_ORDER)).code).toBe('response_mismatch');
  });
});

describe('summarizeOrder: other refusals', () => {
  it('refuses another input amount', () => {
    const other = { ...ROUTING_FEE_ORDER, inAmount: '999999999' };
    expect(failure(() => summarize(other)).code).toBe('response_mismatch');
  });

  it('refuses a minimum above the quoted output', () => {
    const other = { ...ROUTING_FEE_ORDER, otherAmountThreshold: '73185205' };
    expect(failure(() => summarize(other)).code).toBe('response_mismatch');
  });

  it('refuses a fee payer nobody explains', () => {
    const transaction = wireTransaction([
      { address: STRANGER, signed: false },
      { address: TAKER, signed: false },
    ]);
    const other = { ...ROUTING_FEE_ORDER, signatureFeePayer: STRANGER, transaction };
    expect(failure(() => summarize(other)).code).toBe('unexpected_signer');
  });

  it('refuses a transaction the taker has already signed or cannot sign', () => {
    const signed = wireTransaction([{ address: TAKER, signed: true }]);
    expect(failure(() => summarize({ ...ROUTING_FEE_ORDER, transaction: signed })).code).toBe(
      'unexpected_signer',
    );
    const absent = wireTransaction([{ address: STRANGER, signed: false }]);
    const noTaker = { ...ROUTING_FEE_ORDER, signatureFeePayer: undefined, transaction: absent };
    expect(failure(() => summarize(noTaker)).code).toBe('unexpected_signer');
  });

  it('refuses a v1 transaction and bytes that are not a transaction', () => {
    const v1 = { ...ROUTING_FEE_ORDER, transactionVersion: 1 };
    expect(failure(() => summarize(v1)).code).toBe('transaction_unreadable');
    const junk = { ...ROUTING_FEE_ORDER, transaction: 'AAAA' };
    expect(failure(() => summarize(junk)).code).toBe('transaction_unreadable');
  });

  it('says why an order was priced but not built', () => {
    const error = failure(() => summarize(UNBUILDABLE_ORDER));
    expect(error.code).toBe('not_buildable');
    expect(error.reason).toBe('insufficient_funds');
    expect(error.message).not.toContain('Insufficient');
  });

  it('refuses a quote that came back without a transaction', () => {
    expect(failure(() => summarize({ ...ROUTING_FEE_ORDER, transaction: null })).code).toBe(
      'no_transaction',
    );
  });
});

describe('notBuildableReason', () => {
  it('reads the same code differently per router, as the docs say', () => {
    expect(notBuildableReason('metis', 2)).toBe('insufficient_sol');
    expect(notBuildableReason('jupiterz', 2)).toBe('missing_token_account');
    expect(notBuildableReason('okx', 3)).toBe('below_gasless_minimum');
    expect(notBuildableReason('jupiterz', 3)).toBe('quote_unbuildable');
    expect(notBuildableReason('dflow', 9)).toBe('unknown');
  });
});

describe('OrderResponse: a malformed response', () => {
  it('fails with a shape error that names no field and quotes no value', () => {
    const error = failure(() => parseShape(OrderResponse, MALFORMED_ORDER));
    expect(error.code).toBe('shape');
    expect(error.message).toBe('jupiter shape: * (depth 1): invalid_type');
  });

  it('ignores fields it does not know', () => {
    const extra = { ...ROUTING_FEE_ORDER, somethingNew: { nested: [1, 2, 3] } };
    expect(summarize(extra).facts.output.quoted).toBe(73_185_204n);
  });

  it('refuses amounts beyond 2^64 - 1 and amounts with leading zeros', () => {
    const huge = { ...ROUTING_FEE_ORDER, outAmount: '18446744073709551616' };
    expect(failure(() => parseShape(OrderResponse, huge)).code).toBe('shape');
    const padded = { ...ROUTING_FEE_ORDER, outAmount: '073185204' };
    expect(failure(() => parseShape(OrderResponse, padded)).code).toBe('shape');
  });

  it('refuses a router it does not know', () => {
    const other = { ...ROUTING_FEE_ORDER, router: 'newrouter' };
    expect(failure(() => parseShape(OrderResponse, other)).code).toBe('shape');
  });
});
