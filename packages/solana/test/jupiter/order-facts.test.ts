import { getBase64Decoder, getBase64Encoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { JupiterError, parseShape } from '../../src/jupiter/errors';
import { describeOrder, notBuildableReason, summarizeOrder } from '../../src/jupiter/order-facts';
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
  USDC_TO_SOL,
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

const codeOf = (fixture: unknown): string => failure(() => summarize(fixture)).code;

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
    expect(facts.slippageBps).toBe('1');
  });

  it('has no routing fee on a pair Jupiter charges nothing for', () => {
    expect(facts.routingFee).toBeNull();
  });

  it('says the taker pays every fee, in lamports, and is the only signer', () => {
    expect(facts.networkFees).toEqual({
      gasless: false,
      signature: { payer: 'taker', payerAddress: TAKER, lamports: 5000n },
      priority: { payer: 'taker', payerAddress: TAKER, lamports: 2114n },
      rent: { payer: 'taker', payerAddress: TAKER, lamports: 0n },
    });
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

  it('cannot be changed after the fact, at any depth', () => {
    for (const part of [facts, facts.output, facts.networkFees.signature, facts.signers[0]]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
    expect(() => {
      Object.assign(facts.output, { minimum: 1n });
    }).toThrow(TypeError);
    expect(facts.output.minimum).toBe(24_994_012n);
  });
});

describe('summarizeOrder: a market-maker order', () => {
  const { facts } = summarize(MARKET_MAKER_ORDER);

  it("names the market maker and its address; as the docs say, it hasn't signed yet", () => {
    expect(facts.router).toBe('jupiterz');
    expect(facts.marketMaker).toEqual({ address: MAKER, alreadySigned: false });
    expect(facts.signers.map((signer) => signer.role)).toEqual([
      'market_maker',
      'taker',
      'jupiter_gas_sponsor',
    ]);
  });

  it('says so when a signature is already present in a slot', () => {
    const presigned = wireTransaction([
      { address: MAKER, signed: true },
      { address: TAKER, signed: false },
      { address: JUPITER_GAS_SPONSOR, signed: false },
    ]);
    const { facts: signed } = summarize({ ...MARKET_MAKER_ORDER, transaction: presigned });
    expect(signed.marketMaker).toEqual({ address: MAKER, alreadySigned: true });
  });

  it('is gasless with the maker paying the network fee and the sponsor the rent', () => {
    expect(facts.networkFees).toEqual({
      gasless: true,
      signature: { payer: 'market_maker', payerAddress: MAKER, lamports: 5000n },
      priority: { payer: 'market_maker', payerAddress: MAKER, lamports: 0n },
      rent: {
        payer: 'jupiter_gas_sponsor',
        payerAddress: JUPITER_GAS_SPONSOR,
        lamports: 2_039_280n,
      },
    });
  });

  it('shows that the taker pays the rent when the response says so, though it is gasless', () => {
    const transaction = wireTransaction([
      { address: MAKER, signed: false },
      { address: TAKER, signed: false },
    ]);
    const takerRent = { ...MARKET_MAKER_ORDER, rentFeePayer: TAKER, transaction };
    const { networkFees } = summarize(takerRent).facts;
    expect(networkFees.gasless).toBe(true);
    expect(networkFees.rent).toEqual({ payer: 'taker', payerAddress: TAKER, lamports: 2_039_280n });
  });

  it('expires at the quote expiry, 35 seconds after receipt', () => {
    expect(facts.expiry.expiresAtMs).toBe(RECEIVED_AT + 35_000);
    expect(facts.expiry.lastValidBlockHeight).toBeNull();
  });

  it('finds the market maker from the fee payer when `maker` is absent, as the docs allow', () => {
    const { facts: withoutMaker } = summarize({ ...MARKET_MAKER_ORDER, maker: undefined });
    expect(withoutMaker.marketMaker).toEqual({ address: MAKER, alreadySigned: false });
  });

  it('is refused without a readable quote expiry', () => {
    expect(codeOf({ ...MARKET_MAKER_ORDER, expireAt: undefined })).toBe('expiry_unreadable');
    expect(codeOf({ ...MARKET_MAKER_ORDER, expireAt: 'soon' })).toBe('expiry_unreadable');
  });

  it('states a total above the platform rate (30 against 2 bps) only as a rate', () => {
    // 28 bps of 1 SOL is 2,800,000 lamports; the sponsor pays 2,039,280: within twice that.
    const { routingFee } = summarize({ ...MARKET_MAKER_ORDER, feeBps: 30 }).facts;
    expect(routingFee?.total).toEqual({ kind: 'rate_only', bps: '30' });
    expect(routingFee?.platform).toEqual({ bps: '2', amount: 200_000n });
  });

  it("refuses an extra that only the market maker's lamports could justify", () => {
    // The maker pays 3,005,000 lamports, which would cover 2,800,000 twice over, but
    // Jupiter recoups only its sponsor's costs, and the sponsor pays 0 here.
    const makerPays = { ...MARKET_MAKER_ORDER, feeBps: 30, prioritizationFeeLamports: 3_000_000 };
    expect(codeOf({ ...makerPays, rentFeeLamports: 0 })).toBe('unexplained_fee');
    expect(codeOf({ ...makerPays, rentFeePayer: MAKER })).toBe('unexplained_fee');
    // In USDC no lamports can value the extra, so the sponsor paying nothing is what refuses it.
    const inUsdc = { feeMint: USDC, platformFee: { amount: '14637', feeBps: 2, feeMint: USDC } };
    expect(codeOf({ ...makerPays, ...inUsdc, rentFeePayer: MAKER })).toBe('unexplained_fee');
  });

  it('refuses that total when the lamports the sponsor pays cannot explain it', () => {
    expect(codeOf({ ...MARKET_MAKER_ORDER, feeBps: 30, rentFeeLamports: 0 })).toBe(
      'unexplained_fee',
    );
  });
});

describe('summarizeOrder: a gasless order', () => {
  const { facts } = summarize(GASLESS_ORDER, USDC_TO_SOL);
  const gasless = (changes: object): string =>
    failure(() => summarize({ ...GASLESS_ORDER, ...changes }, USDC_TO_SOL)).code;

  it("says Jupiter's sponsor pays the network fee", () => {
    expect(facts.networkFees.gasless).toBe(true);
    expect(facts.networkFees.signature).toEqual({
      payer: 'jupiter_gas_sponsor',
      payerAddress: JUPITER_GAS_SPONSOR,
      lamports: 10_000n,
    });
  });

  it('splits the fee: the stated platform part, and the total as a rate only', () => {
    expect(facts.routingFee).toEqual({
      mint: SOL,
      symbol: 'SOL',
      platform: { bps: '2', amount: 27_300n },
      total: { kind: 'rate_only', bps: '7' },
    });
  });

  it('refuses an extra fee when the sponsor pays only the signature fee', () => {
    const takerPriority = { prioritizationFeePayer: TAKER, gasless: false, feeBps: 50 };
    expect(gasless(takerPriority)).toBe('unexplained_fee');
    const unnamed = { prioritizationFeePayer: undefined, gasless: undefined, feeBps: 50 };
    expect(gasless(unnamed)).toBe('unexplained_fee');
    // Without lamports to value it against, only the gasless rule stands in the way.
    const noLamports = { ...takerPriority, signatureFeeLamports: undefined };
    expect(gasless(noLamports)).toBe('unexplained_fee');
  });

  it('refuses it on a stablecoin fee too, which lamports cannot value', () => {
    const stable = {
      ...ROUTED_ORDER,
      feeBps: 50,
      signatureFeePayer: JUPITER_GAS_SPONSOR,
      transaction: wireTransaction([
        { address: JUPITER_GAS_SPONSOR, signed: false },
        { address: TAKER, signed: false },
      ]),
    };
    expect(failure(() => summarize(stable, USDC_TO_USDT)).code).toBe('unexplained_fee');
  });

  it('refuses an absurd total rate, whoever pays', () => {
    const absurd = { feeBps: 9999, platformFee: { amount: '27300', feeBps: 2, feeMint: SOL } };
    expect(gasless(absurd)).toBe('fee_too_high');
    expect(gasless({ feeBps: 2500.000001 })).toBe('fee_too_high');
  });

  it('passes an ordinary USD 10 gasless order that pays a token account rent, at SOL USD 200', () => {
    // 10 USDC buys 0.05 SOL; the sponsor pays 2,109,280 lamports, 422 bps of the output.
    const dearSol = {
      outAmount: '50000000',
      otherAmountThreshold: '49975000',
      feeBps: 424,
      platformFee: { amount: '10000', feeBps: 2, feeMint: SOL },
      rentFeeLamports: 2039280,
    };
    const { routingFee } = summarize({ ...GASLESS_ORDER, ...dearSol }, USDC_TO_SOL).facts;
    expect(routingFee?.total).toEqual({ kind: 'rate_only', bps: '424' });
  });

  it('refuses an extra worth plainly more than the gas the sponsor paid', () => {
    // 18 bps of 0.1365 SOL is 245,700 lamports, against 70,000 sponsored.
    expect(gasless({ feeBps: 20 })).toBe('unexplained_fee');
  });

  it('bounds the extra by the cap alone when the lamports are not stated', () => {
    const unstated = {
      feeBps: 20,
      signatureFeeLamports: undefined,
      prioritizationFeeLamports: undefined,
      rentFeeLamports: undefined,
    };
    const { routingFee } = summarize({ ...GASLESS_ORDER, ...unstated }, USDC_TO_SOL).facts;
    expect(routingFee?.total).toEqual({ kind: 'rate_only', bps: '20' });
  });

  it('is refused when the response calls it gasless but the taker pays', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, gasless: true })).toBe('response_mismatch');
  });
});

describe('summarizeOrder: an order with a routing fee', () => {
  const { facts } = summarize(ROUTING_FEE_ORDER);

  it("states Jupiter's fee: mint, and the same rate and amount for platform and total", () => {
    expect(facts.routingFee).toEqual({
      mint: SOL,
      symbol: 'SOL',
      platform: { bps: '2', amount: 200_000n },
      total: { kind: 'amount', bps: '2', amount: 200_000n },
    });
  });

  it('lists each venue once', () => {
    expect(facts.venues).toEqual(['SolFi', 'Raydium CLMM']);
  });

  it('reads a fractional rate exactly, without refusing the order', () => {
    const half = {
      ...ROUTING_FEE_ORDER,
      feeBps: 2.5,
      platformFee: { amount: '250000', feeBps: 2.5 },
    };
    expect(summarize(half).facts.routingFee?.total).toEqual({
      kind: 'amount',
      bps: '2.5',
      amount: 250_000n,
    });
    const tooFine = { ...ROUTING_FEE_ORDER, feeBps: 0.0000001 };
    expect(failure(() => parseShape(OrderResponse, tooFine)).code).toBe('shape');
  });

  it('is stated as a rate when Jupiter gives no amount, as its live API does', () => {
    const platformFee = { feeBps: 2, feeMint: SOL };
    expect(summarize({ ...ROUTING_FEE_ORDER, platformFee }).facts.routingFee).toEqual({
      mint: SOL,
      symbol: 'SOL',
      platform: { bps: '2', amount: null },
      total: { kind: 'rate_only', bps: '2' },
    });
  });

  it('is none when Jupiter gives no amount and no rate', () => {
    const none = { feeBps: 0, platformFee: { feeBps: 0, feeMint: SOL } };
    expect(summarize({ ...ROUTING_FEE_ORDER, ...none }).facts.routingFee).toBeNull();
  });

  it('is refused when a fee is charged but no platform fee is stated', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, platformFee: undefined })).toBe('fee_unreadable');
  });

  it('is refused when a nonzero rate comes with an amount of 0', () => {
    const zero = { ...ROUTING_FEE_ORDER, platformFee: { amount: '0', feeBps: 2, feeMint: SOL } };
    expect(codeOf(zero)).toBe('fee_unreadable');
  });

  it('is refused when the fee is in a third mint, or two mints are named', () => {
    const third = {
      ...ROUTING_FEE_ORDER,
      feeMint: USDT,
      platformFee: { amount: '1', feeBps: 2, feeMint: USDT },
    };
    expect(codeOf(third)).toBe('fee_unreadable');
    const two = {
      ...ROUTING_FEE_ORDER,
      platformFee: { amount: '200000', feeBps: 2, feeMint: USDC },
    };
    expect(codeOf(two)).toBe('fee_unreadable');
  });

  it('is refused when the platform rate is above the total', () => {
    const above = { ...ROUTING_FEE_ORDER, feeBps: 1 };
    expect(codeOf(above)).toBe('fee_unreadable');
  });

  it("is refused when the total exceeds the platform rate and Jupiter's sponsor doesn't pay", () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, feeBps: 7 })).toBe('unexplained_fee');
  });
});

describe('summarizeOrder: an order carrying an integrator fee', () => {
  it('is refused', () => {
    expect(codeOf(INTEGRATOR_FEE_ORDER)).toBe('integrator_fee');
  });

  it('is refused whatever the fee rate says, once a referral account is named', () => {
    const quiet = { ...ROUTING_FEE_ORDER, referralAccount: INTEGRATOR_FEE_ORDER.referralAccount };
    expect(codeOf(quiet)).toBe('integrator_fee');
  });

  it('accepts an empty referral field, which names no account', () => {
    expect(
      summarize({ ...ROUTING_FEE_ORDER, referralAccount: '' }).facts.routingFee,
    ).not.toBeNull();
  });
});

describe('summarizeOrder: signers and payers', () => {
  const strangerFirst = wireTransaction([
    { address: STRANGER, signed: false },
    { address: TAKER, signed: false },
  ]);

  it('refuses a stranger named as `maker` on a route that is not JupiterZ', () => {
    const disguised = {
      ...ROUTING_FEE_ORDER,
      feeBps: 40,
      maker: STRANGER,
      signatureFeePayer: STRANGER,
      gasless: true,
      transaction: strangerFirst,
    };
    expect(codeOf(disguised)).toBe('unexpected_signer');
    expect(codeOf({ ...ROUTING_FEE_ORDER, maker: STRANGER })).toBe('unexpected_signer');
  });

  it('refuses a fee payer nobody explains', () => {
    const other = { ...ROUTING_FEE_ORDER, signatureFeePayer: STRANGER, transaction: strangerFirst };
    expect(codeOf(other)).toBe('unexpected_signer');
  });

  it('refuses an extra signer nobody can identify, even one that pays nothing', () => {
    const extra = wireTransaction([
      { address: TAKER, signed: false },
      { address: STRANGER, signed: false },
    ]);
    expect(codeOf({ ...ROUTING_FEE_ORDER, transaction: extra })).toBe('unexpected_signer');
  });

  it('refuses a response naming another fee payer than the transaction has', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, signatureFeePayer: JUPITER_GAS_SPONSOR })).toBe(
      'response_mismatch',
    );
  });

  it('refuses a payer named for a nonzero amount that does not sign the transaction', () => {
    const paying = {
      ...ROUTING_FEE_ORDER,
      rentFeePayer: JUPITER_GAS_SPONSOR,
      rentFeeLamports: 2039280,
    };
    expect(codeOf(paying)).toBe('response_mismatch');
  });

  it('accepts a known payer named for 0 lamports without a signer slot, as on RFQ routes', () => {
    const transaction = wireTransaction([
      { address: MAKER, signed: false },
      { address: TAKER, signed: false },
    ]);
    const existingAccount = { ...MARKET_MAKER_ORDER, rentFeeLamports: 0, transaction };
    expect(summarize(existingAccount).facts.networkFees.rent).toEqual({
      payer: 'jupiter_gas_sponsor',
      payerAddress: JUPITER_GAS_SPONSOR,
      lamports: 0n,
    });
    expect(codeOf({ ...existingAccount, rentFeePayer: STRANGER })).toBe('unexpected_signer');
  });

  it('refuses a transaction whose signature slots do not match its signers', () => {
    const two = getBase64Encoder().encode(
      wireTransaction([
        { address: JUPITER_GAS_SPONSOR, signed: false },
        { address: TAKER, signed: false },
      ]),
    );
    // One slot dropped: the message still names two signers.
    const short = getBase64Decoder().decode(Uint8Array.from([1, ...two.slice(1 + 64)]));
    const unreadable = failure(() =>
      summarize({ ...GASLESS_ORDER, transaction: short }, USDC_TO_SOL),
    );
    expect(unreadable.code).toBe('transaction_unreadable');
  });

  it('refuses a transaction the taker has already signed or cannot sign', () => {
    const signed = wireTransaction([{ address: TAKER, signed: true }]);
    expect(codeOf({ ...ROUTING_FEE_ORDER, transaction: signed })).toBe('unexpected_signer');
    const absent = wireTransaction([{ address: STRANGER, signed: false }]);
    const noTaker = { ...ROUTING_FEE_ORDER, signatureFeePayer: undefined, transaction: absent };
    expect(codeOf(noTaker)).toBe('unexpected_signer');
  });
});

describe('summarizeOrder: a mint outside the beta list', () => {
  it('is refused in the response', () => {
    const error = failure(() => summarize(FOREIGN_MINT_ORDER));
    expect(error.code).toBe('mint_not_allowed');
    expect(error.message).not.toContain(FOREIGN_MINT);
  });

  it('is refused when the answer is for another pair of beta tokens', () => {
    expect(codeOf(ROUTED_ORDER)).toBe('response_mismatch');
  });
});

describe('summarizeOrder: other refusals', () => {
  it('refuses another input amount, and another taker', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, inAmount: '999999999' })).toBe('response_mismatch');
    expect(codeOf({ ...ROUTING_FEE_ORDER, taker: STRANGER })).toBe('response_mismatch');
  });

  it('refuses a minimum above the quoted output', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, otherAmountThreshold: '73185205' })).toBe(
      'response_mismatch',
    );
  });

  it('refuses a minimum more than 300 bps below the quote, such as 1 base unit', () => {
    // 3% of 73,185,204 is 2,195,556.12: a minimum of 70,989,648 is just within it, 70,989,647 is not.
    // What is promised is that less the 2 bps fee.
    const atCap = { ...ROUTING_FEE_ORDER, otherAmountThreshold: '70989648' };
    expect(summarize(atCap).facts.output.minimum).toBe(70_975_450n);
    expect(codeOf({ ...ROUTING_FEE_ORDER, otherAmountThreshold: '70989647' })).toBe(
      'slippage_too_high',
    );
    expect(codeOf({ ...ROUTING_FEE_ORDER, otherAmountThreshold: '1' })).toBe('slippage_too_high');
  });

  it('refuses a v1 transaction and bytes that are not a transaction', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, transactionVersion: 1 })).toBe('transaction_unreadable');
    expect(codeOf({ ...ROUTING_FEE_ORDER, transaction: 'AAAA' })).toBe('transaction_unreadable');
  });

  it('says why an order was priced but not built', () => {
    const error = failure(() => summarize(UNBUILDABLE_ORDER));
    expect(error.code).toBe('not_buildable');
    expect(error.reason).toBe('insufficient_funds');
    expect(error.message).not.toContain('Insufficient');
  });

  it('refuses a quote that came back without a transaction', () => {
    expect(codeOf({ ...ROUTING_FEE_ORDER, transaction: null })).toBe('no_transaction');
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

describe('describeOrder', () => {
  it('gives fixed words only: no address, signature, amount or request ID', () => {
    const routed = summarize(ROUTING_FEE_ORDER).facts;
    const rfq = summarize(MARKET_MAKER_ORDER).facts;
    const gasless = summarize(GASLESS_ORDER, USDC_TO_SOL).facts;
    expect(describeOrder(routed)).toBe(
      'order metis ultra fee_payer=taker gasless=false signers=taker fee=amount',
    );
    expect(describeOrder(rfq)).toBe(
      'order jupiterz ultra fee_payer=market_maker gasless=true signers=market_maker,taker,jupiter_gas_sponsor fee=amount',
    );
    expect(describeOrder(gasless)).toContain('fee=rate_only');
    for (const facts of [routed, rfq, gasless]) {
      const text = describeOrder(facts);
      for (const secret of [TAKER, MAKER, facts.requestId, '200000', '73185204']) {
        expect(text).not.toContain(secret);
      }
    }
  });
});
