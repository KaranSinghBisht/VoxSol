/**
 * Jupiter Swap API V2 answers, WRITTEN BY HAND from the documented shapes on
 * 7 Dec 2026. NOT YET CONFIRMED AGAINST A LIVE RESPONSE.
 *
 * Sources, all read on 7 Dec 2026:
 * - https://developers.jup.ag/docs/api-reference/swap/order.md
 * - https://developers.jup.ag/docs/api-reference/swap/execute.md
 * - https://developers.jup.ag/docs/api-reference/swap/build.md
 * - https://developers.jup.ag/docs/swap/order-and-execute.md
 * - https://developers.jup.ag/docs/swap/advanced/gasless.md
 * - https://developers.jup.ag/docs/portal/rate-limits.md
 *
 * To confirm: run `JUPITER_API_KEY=... pnpm --filter @voxsol/solana
 * jupiter:shape` (with JUPITER_SHAPE_TAKER set to a throwaway wallet for a
 * built transaction) and compare the field names and types it prints with
 * these. Fields the docs mark as open questions are listed in the README.
 *
 * Every address here is a placeholder (32 equal bytes), except the beta
 * mints and Jupiter's documented gas sponsor. Every transaction is a minimal
 * v0 transaction built by `wireTransaction`, not one Jupiter produced.
 */
import { TOKENS } from '@voxsol/intents/tokens';
import { JUPITER_GAS_SPONSOR } from '../../src/jupiter/order-signers';
import type { SwapRequest } from '../../src/jupiter/pair';
import { placeholderAddress, wireTransaction, type Answer } from './helpers';

export const TAKER = placeholderAddress(1);
export const MAKER = placeholderAddress(2);
export const STRANGER = placeholderAddress(3);
/** A mint outside the beta list. */
export const FOREIGN_MINT = placeholderAddress(9);
export const REFERRAL_ACCOUNT = placeholderAddress(10);

export const SOL = TOKENS.SOL.mint;
export const USDC = TOKENS.USDC.mint;
export const USDT = TOKENS.USDT.mint;

/** 1 SOL to USDC. */
export const SOL_TO_USDC: SwapRequest = {
  inputMint: SOL,
  outputMint: USDC,
  amount: 1_000_000_000n,
  taker: TAKER,
};

/** 25 USDC to USDT: a stable pair, which carries no platform fee. */
export const USDC_TO_USDT: SwapRequest = {
  inputMint: USDC,
  outputMint: USDT,
  amount: 25_000_000n,
  taker: TAKER,
};

/** 10 USDC to SOL: what a taker without SOL sells, so Jupiter may sponsor the gas. */
export const USDC_TO_SOL: SwapRequest = {
  inputMint: USDC,
  outputMint: SOL,
  amount: 10_000_000n,
  taker: TAKER,
};

const TAKER_PAYS = wireTransaction([{ address: TAKER, signed: false }]);

/** A Metis route on a stable pair: the taker pays its own fees, no routing fee. */
export const ROUTED_ORDER = {
  mode: 'ultra',
  inputMint: USDC,
  outputMint: USDT,
  inAmount: '25000000',
  outAmount: '24996512',
  otherAmountThreshold: '24994012',
  swapMode: 'ExactIn',
  slippageBps: 1,
  priceImpact: -0.0011,
  priceImpactPct: '-0.000011',
  routePlan: [
    {
      swapInfo: {
        ammKey: placeholderAddress(20),
        label: 'Meteora DLMM',
        inputMint: USDC,
        outputMint: USDT,
        inAmount: '25000000',
        outAmount: '24996512',
      },
      percent: 100,
      bps: 10000,
    },
  ],
  feeMint: USDC,
  feeBps: 0,
  platformFee: { amount: '0', feeBps: 0, feeMint: USDC },
  signatureFeeLamports: 5000,
  signatureFeePayer: TAKER,
  prioritizationFeeLamports: 2114,
  prioritizationFeePayer: TAKER,
  rentFeeLamports: 0,
  rentFeePayer: TAKER,
  swapType: 'aggregator',
  router: 'metis',
  transactionVersion: 0,
  transaction: TAKER_PAYS,
  lastValidBlockHeight: '389122417',
  gasless: false,
  requestId: '019af1c2-7d3e-7000-8a11-5a2b9c0d1e2f',
  totalTime: 412,
  taker: TAKER,
};

/** SOL to USDC on Metis: Jupiter's 2 bps platform fee, taken in SOL. */
export const ROUTING_FEE_ORDER = {
  ...ROUTED_ORDER,
  inputMint: SOL,
  outputMint: USDC,
  inAmount: '1000000000',
  outAmount: '73185204',
  otherAmountThreshold: '73148611',
  slippageBps: 5,
  routePlan: [
    { swapInfo: { label: 'SolFi' }, percent: 60, bps: 6000 },
    { swapInfo: { label: 'Raydium CLMM' }, percent: 40, bps: 4000 },
  ],
  feeMint: SOL,
  feeBps: 2,
  platformFee: { amount: '200000', feeBps: 2, feeMint: SOL },
};

/**
 * A JupiterZ (RFQ) order. The market maker pays the network fee and, as the
 * docs say, signs during /execute, so its slot is still empty. Jupiter's gas
 * sponsor pays the rent for the taker's output token account, so it signs
 * too.
 */
export const MARKET_MAKER_ORDER = {
  ...ROUTING_FEE_ORDER,
  routePlan: [{ swapInfo: { label: 'JupiterZ' }, percent: 100, bps: 10000 }],
  swapType: 'rfq',
  router: 'jupiterz',
  signatureFeeLamports: 5000,
  signatureFeePayer: MAKER,
  prioritizationFeeLamports: 0,
  prioritizationFeePayer: MAKER,
  rentFeeLamports: 2039280,
  rentFeePayer: JUPITER_GAS_SPONSOR,
  gasless: true,
  transaction: wireTransaction([
    { address: MAKER, signed: false },
    { address: TAKER, signed: false },
    { address: JUPITER_GAS_SPONSOR, signed: false },
  ]),
  lastValidBlockHeight: undefined,
  quoteId: '6a4f1d4e-90b2-4c8e-9d61-0f6c0b5a7e31',
  maker: MAKER,
  expireAt: '2026-12-07T06:00:35.000Z',
};

/**
 * Automatic gasless, as it happens for a taker with under 0.01 SOL: selling
 * 10 USDC for SOL. Jupiter's sponsor pays 70,000 lamports of fees, and the
 * total rate (7 bps) adds 5 bps of recoup, about 68,250 lamports of the SOL
 * output, to the 2 bps platform fee. The output is native SOL, so no token
 * account is created and the rent is 0.
 */
export const GASLESS_ORDER = {
  ...ROUTED_ORDER,
  inputMint: USDC,
  outputMint: SOL,
  inAmount: '10000000',
  outAmount: '136500000',
  otherAmountThreshold: '136431750',
  slippageBps: 5,
  routePlan: [{ swapInfo: { label: 'Raydium CLMM' }, percent: 100, bps: 10000 }],
  feeMint: SOL,
  feeBps: 7,
  platformFee: { amount: '27300', feeBps: 2, feeMint: SOL },
  signatureFeeLamports: 10000,
  signatureFeePayer: JUPITER_GAS_SPONSOR,
  prioritizationFeeLamports: 60000,
  prioritizationFeePayer: JUPITER_GAS_SPONSOR,
  rentFeeLamports: 0,
  rentFeePayer: JUPITER_GAS_SPONSOR,
  gasless: true,
  transaction: wireTransaction([
    { address: JUPITER_GAS_SPONSOR, signed: false },
    { address: TAKER, signed: false },
  ]),
};

/** A referral (integrator) fee of 50 bps: VoxSol must refuse it. */
export const INTEGRATOR_FEE_ORDER = {
  ...ROUTING_FEE_ORDER,
  mode: 'manual',
  referralAccount: REFERRAL_ACCOUNT,
  feeBps: 50,
  platformFee: { amount: '5000000', feeBps: 50, feeMint: SOL },
};

/** The output mint is not a beta token. */
export const FOREIGN_MINT_ORDER = { ...ROUTING_FEE_ORDER, outputMint: FOREIGN_MINT };

/** `outAmount` as a JSON number instead of a string. */
export const MALFORMED_ORDER = { ...ROUTING_FEE_ORDER, outAmount: 73185204 };

/** Priced but not built: the taker lacks the input (Metis error code 1). */
export const UNBUILDABLE_ORDER = {
  ...ROUTING_FEE_ORDER,
  transaction: '',
  errorCode: 1,
  errorMessage: 'Insufficient funds',
  error: 'Insufficient funds',
};

/** A 429 from the API gateway, naming a two-second wait. */
export const RATE_LIMITED: Answer = {
  status: 429,
  body: { error: '[API Gateway] Too many requests' },
  headers: { 'Retry-After': '2', 'x-ratelimit-remaining': '-1', 'x-ratelimit-current': '61' },
};

/** /execute answers, one per documented outcome. */
export const LANDED_SIGNATURE_BYTE = 0x33;

export function executeSuccess(signature: string): Answer {
  return {
    status: 200,
    body: {
      status: 'Success',
      signature,
      slot: '391204118',
      code: 0,
      totalInputAmount: '1000000000',
      totalOutputAmount: '73181430',
      inputAmountResult: '999800000',
      outputAmountResult: '73181430',
      swapEvents: [
        { inputMint: SOL, inputAmount: '999800000', outputMint: USDC, outputAmount: '73181430' },
      ],
    },
  };
}

export function executeFailed(code: number, signature?: string): Answer {
  return {
    status: 200,
    body: { status: 'Failed', signature, code, error: 'documented error text, never read' },
  };
}

export const EXECUTE_BAD_REQUEST: Answer = {
  status: 400,
  body: { error: 'Invalid signed transaction', code: -2 },
};

export function executeServerError(signature: string): Answer {
  return { status: 500, body: { signature, error: 'internal error, never read' } };
}
