import { AccountRole, getBase58Encoder, type Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { checkTransaction } from '@voxsol/solana/verify';
import { describe, expect, it } from 'vitest';
import {
  PYTH_RECEIVER_PROGRAM,
  PYTH_SOL_USD_ACCOUNT,
  SOL_USD_FEED_ID,
} from '@/features/chain/sol-usd-oracle';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { swapApprovalFor, type SwapChoice } from '../approval';
import type { SwapFacts } from '../contract';
import { prepareSwap, type Offer, type PrepareSwapDeps } from '../prepare-swap';
import { AMOUNT, MINIMUM, PROMISED, QUOTED, swapWire, type SwapShape } from './swap-fixtures';
import { makeSwapWorld, NOW, type SwapWorld } from './swap-world';

const CHOICE: SwapChoice = { from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } };

const FACTS: SwapFacts = {
  from: 'USDC',
  to: 'USDT',
  amount: AMOUNT.toString(),
  quoted: QUOTED.toString(),
  minimum: MINIMUM.toString(),
  routingFee: null,
  payer: 'wallet',
  networkFee: '5000',
  accountDeposit: '0',
  venues: ['Test Pool'],
  quoteExpiresAt: null,
};

/** A Pyth SOL/USD account at $60.00, conf 0.02%, posted 10 slots and 10 seconds before the read. */
function oracleRead() {
  const bytes = new Uint8Array(134);
  const view = new DataView(bytes.buffer);
  bytes.set([0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd], 0);
  bytes.set(getBase58Encoder().encode(PYTH_SOL_USD_ACCOUNT), 8);
  bytes[40] = 1;
  bytes.set(
    Array.from(SOL_USD_FEED_ID.match(/../g) ?? [], (pair) => parseInt(pair, 16)),
    41,
  );
  view.setBigInt64(73, 6_000_000_000n, true);
  view.setBigUint64(81, 1_200_000n, true);
  view.setInt32(89, -8, true);
  view.setBigInt64(93, 1_796_735_435n, true);
  view.setBigUint64(125, 990n, true);
  const data = Buffer.from(bytes).toString('base64');
  const clock = new Uint8Array(40);
  new DataView(clock.buffer).setBigInt64(32, 1_796_735_445n, true);
  return {
    feed: { owner: PYTH_RECEIVER_PROGRAM, data },
    clock: {
      owner: 'Sysvar1111111111111111111111111111111111111',
      data: Buffer.from(clock).toString('base64'),
    },
    contextSlot: 1_000n,
  };
}

/** The minContextSlot each oracle read asked for. */
const oracleReads: (bigint | null)[] = [];

function depsOf(world: SwapWorld, oracle = true): PrepareSwapDeps {
  return {
    wallet: world.wallet.address,
    check: (wire, approval) =>
      checkTransaction(wire, approval, {
        rpc: world.chain.observation,
        loadLookupTables: () => Promise.resolve({}),
      }),
    lifeBound: () => Promise.resolve(1_000_225n),
    simulationSlot: () => 990n,
    readOracle: (minContextSlot) => {
      oracleReads.push(minContextSlot);
      return Promise.resolve(
        oracle ? { ok: true, value: oracleRead() } : { ok: false, failure: 'unreachable' },
      );
    },
    now: () => NOW,
  };
}

async function offerOf(
  world: SwapWorld,
  facts: Partial<SwapFacts> = {},
  shape: Partial<SwapShape> = {},
) {
  const offer: Offer = {
    proposalId: '00000000-0000-4000-9000-000000000001',
    expiresAt: NOW + 600_000,
    transaction: await swapWire({ ...world.shape, ...shape }),
    facts: { ...FACTS, ...facts },
    prices: { usdPrices: { SOL: 60, USDC: 1, USDT: 1 }, inrPerUsd: 90 },
    language: 'en',
  };
  return offer;
}

async function refusalOf(
  facts: Partial<SwapFacts>,
  shape: Partial<SwapShape> = {},
  choice = CHOICE,
) {
  const world = await makeSwapWorld(shape);
  const prepared = await prepareSwap(choice, await offerOf(world, facts, shape), depsOf(world));
  return prepared.ok ? 'passed' : prepared.refusal;
}

describe('prepareSwap: what the user approves is what gets signed', () => {
  it('passes an honest quote, with the approval built from the choice and the bounded minimum', async () => {
    const world = await makeSwapWorld();
    const prepared = await prepareSwap(CHOICE, await offerOf(world), depsOf(world));
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.refusal));
    expect(prepared.swap.approval).toMatchObject({
      input: { token: 'USDC', maxAmount: AMOUNT },
      output: { token: 'USDT', minAmount: PROMISED },
      maxRoutingFeeBps: 0,
    });
    expect(prepared.swap.freshUntil).toBe(NOW + 40_000);
    expect(prepared.swap.signableUntil).toBe(NOW + 10_000);
  });

  it('refuses a legacy transaction the check passes: the searches find only version 0', async () => {
    const world = await makeSwapWorld();
    const offer = await offerOf(world, {}, { version: 'legacy' });
    const approved = await prepareSwap(CHOICE, await offerOf(world), depsOf(world));
    if (!approved.ok) throw new Error('setup');
    const checked = await depsOf(world).check(offer.transaction, approved.swap.approval);
    expect(checked.ok && checked.value.transaction.version).toBe('legacy');
    expect(await prepareSwap(CHOICE, offer, depsOf(world))).toEqual({
      ok: false,
      refusal: { kind: 'check', reason: 'unsupported_version' },
    });
  });

  it('signs an RFQ quote only with 15 seconds left on it', async () => {
    const world = await makeSwapWorld();
    const soon = new Date(NOW + 20_000).toISOString();
    const prepared = await prepareSwap(
      CHOICE,
      await offerOf(world, { quoteExpiresAt: soon }),
      depsOf(world),
    );
    expect(prepared.ok && prepared.swap.freshUntil).toBe(NOW + 5_000);
    expect(prepared.ok && prepared.swap.signableUntil).toBe(NOW + 5_000);
    const late = new Date(NOW + 14_000).toISOString();
    const refused = await prepareSwap(
      CHOICE,
      await offerOf(world, { quoteExpiresAt: late }),
      depsOf(world),
    );
    expect(refused.ok).toBe(false);
  });
});

describe('what the sheet promises', () => {
  it.each([
    ['SOL', 'USDC', '1000000000', 999_000n],
    ['USDC', 'SOL', '1000000', 999_000n],
    ['USDC', 'USDT', '1000000', 999_800n],
  ] as const)(
    'from %s to %s is a little under the quote’s minimum',
    (from, to, amount, promise) => {
      const facts = { ...FACTS, from, to, amount, quoted: '1000000', minimum: '1000000' };
      const choice: SwapChoice = { from, to, amount: { value: '1', unit: 'token' } };
      const prices = { usdPrices: { SOL: 60, USDC: 1, USDT: 1 }, inrPerUsd: 90 };
      const approved = swapApprovalFor(choice, bytesAddress(1), { facts, prices });
      expect(approved.ok && approved.approval.output.minAmount).toBe(promise);
    },
  );
});

describe('prepareSwap: a quote that replaces one just approved', () => {
  /** What `minimum` is promised as, when at least `atLeast` was approved. */
  async function promisedFor(minimum: bigint, atLeast: bigint) {
    const world = await makeSwapWorld();
    const offer = await offerOf(world, { minimum: minimum.toString() });
    const prepared = await prepareSwap(CHOICE, offer, depsOf(world), atLeast);
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.refusal));
    return prepared.swap.approval.output.minAmount;
  }

  it('is held to what was approved when its own minimum covers it', async () => {
    expect(await promisedFor(MINIMUM, MINIMUM - 1n)).toBe(MINIMUM - 1n);
    expect(await promisedFor(MINIMUM, MINIMUM)).toBe(MINIMUM);
  });

  it('promises what it can when that is better, or when it falls short', async () => {
    expect(await promisedFor(MINIMUM, PROMISED - 1n)).toBe(PROMISED);
    const less = MINIMUM - 5_000n;
    expect(await promisedFor(less, MINIMUM)).toBe(less - (less * 2n) / 10_000n);
  });

  it('is refused when the transaction guarantees less than the user approved', async () => {
    const world = await makeSwapWorld();
    // The server says MINIMUM; its transaction's floor is a little lower.
    const shape = { slippageBps: 12 };
    const offer = await offerOf(world, {}, shape);
    expect((await prepareSwap(CHOICE, offer, depsOf(world))).ok).toBe(true);
    expect(await prepareSwap(CHOICE, offer, depsOf(world), MINIMUM)).toEqual({
      ok: false,
      refusal: { kind: 'check', reason: 'output_too_low' },
    });
  });
});

describe('prepareSwap refuses a hostile or wrong server', () => {
  it('a minimum worse than the rate bound allows', async () => {
    expect(await refusalOf({ minimum: '9000000', quoted: '9000000' })).toEqual({
      kind: 'approval',
      refusal: { kind: 'rate', reason: 'out_of_bound_stable' },
    });
  });

  it('a minimum the on-chain floor doesn’t guarantee', async () => {
    expect(await refusalOf({}, { slippageBps: 9_000 })).toEqual({
      kind: 'check',
      reason: 'output_too_low',
    });
  });

  it('an output into an account that isn’t the wallet’s own', async () => {
    const elsewhere = bytesAddress(77);
    expect(await refusalOf({}, { destination: elsewhere })).toEqual({
      kind: 'check',
      reason: 'wrong_recipient',
    });
  });

  it('a fee over the app’s bound, with the figure, and a fee in a third mint', async () => {
    const fee = { mint: TOKENS.USDC.mint as Address, bps: '350', amount: null };
    expect(await refusalOf({ routingFee: fee })).toEqual({
      kind: 'approval',
      refusal: { kind: 'fee', feePercent: '3.50' },
    });
    const third = { mint: TOKENS.SOL.mint as Address, bps: '2', amount: '1' };
    expect(await refusalOf({ routingFee: third })).toEqual({
      kind: 'approval',
      refusal: { kind: 'mismatch', mismatch: 'fee_mint' },
    });
  });

  it('a route charging more than the fee the user was shown', async () => {
    expect(await refusalOf({}, { platformFeeBps: 50 })).toEqual({
      kind: 'check',
      reason: 'fee_too_high',
    });
  });

  it('an extra instruction', async () => {
    const extra = {
      programAddress: bytesAddress(88),
      accounts: [{ address: bytesAddress(89), role: AccountRole.WRITABLE }],
      data: new Uint8Array([1]),
    };
    expect(await refusalOf({}, { extra: [extra] })).toEqual({
      kind: 'check',
      reason: 'program_not_allowed',
    });
  });

  it('a swapped token, in the facts or in the transaction', async () => {
    expect(await refusalOf({ from: 'USDT', to: 'USDC' })).toEqual({
      kind: 'approval',
      refusal: { kind: 'mismatch', mismatch: 'token' },
    });
    expect(await refusalOf({}, { swapMints: true })).toEqual({
      kind: 'check',
      reason: 'wrong_token',
    });
  });

  it('a payer other than the one stated: an order kind the server hid', async () => {
    expect(await refusalOf({ payer: 'wallet' }, { payer: 'jupiter' })).toEqual({
      kind: 'approval',
      refusal: { kind: 'mismatch', mismatch: 'payer' },
    });
  });

  it('a rate outside the oracle’s bound for SOL, a stale reading, and no reading at all', async () => {
    const world = await makeSwapWorld();
    // The check passes (its result taken from an honest USDC quote): only the rate is in question.
    let passing: Awaited<ReturnType<PrepareSwapDeps['check']>> | null = null;
    const honest = depsOf(world);
    await prepareSwap(CHOICE, await offerOf(world), {
      ...honest,
      check: async (wire, approval) => (passing = await honest.check(wire, approval)),
    });
    const check: PrepareSwapDeps['check'] = () =>
      passing === null ? Promise.reject(new Error('setup')) : Promise.resolve(passing);
    const sol: SwapChoice = { from: 'SOL', to: 'USDC', amount: { value: '0.1', unit: 'token' } };
    const solFacts = { from: 'SOL', to: 'USDC', amount: '100000000' } as const;
    const refusalWith = async (facts: Partial<SwapFacts>, oracle = true) => {
      const prepared = await prepareSwap(sol, await offerOf(world, { ...solFacts, ...facts }), {
        ...depsOf(world, oracle),
        check,
      });
      return prepared.ok ? 'passed' : prepared.refusal;
    };
    // $6.00 of SOL: 5.946, promised as 10 bps less, is 100 bps below and passes; 5.00 is far below.
    oracleReads.length = 0;
    expect(await refusalWith({ quoted: '6000000', minimum: '5946000' })).toBe('passed');
    // Read after the check, from a node at least as far along as its simulation.
    expect(oracleReads).toEqual([990n]);
    expect(await refusalWith({ quoted: '5000000', minimum: '5000000' })).toEqual({
      kind: 'approval',
      refusal: { kind: 'rate', reason: 'out_of_bound' },
    });
    expect(await refusalWith({ quoted: '6000000', minimum: '5946000' }, false)).toEqual({
      kind: 'oracle',
      reason: 'oracle_unavailable',
    });
  });

  it('a minimum above its own quote', async () => {
    expect(await refusalOf({ minimum: '9990001' })).toEqual({
      kind: 'approval',
      refusal: { kind: 'mismatch', mismatch: 'quote' },
    });
  });

  it('another amount than the one typed', async () => {
    expect(await refusalOf({ amount: '10000001' })).toEqual({
      kind: 'approval',
      refusal: { kind: 'mismatch', mismatch: 'amount' },
    });
  });
});

describe('swapApprovalFor: an amount typed in rupees or dollars', () => {
  const PRICES = { usdPrices: { SOL: 60, USDC: 1, USDT: 1 }, inrPerUsd: 90 };
  const approve = (
    amount: SwapChoice['amount'],
    prices: Offer['prices'] = PRICES,
    pair: Pick<SwapChoice, 'from' | 'to'> = CHOICE,
  ) => {
    const facts = { ...FACTS, from: pair.from, to: pair.to };
    const outcome = swapApprovalFor({ ...pair, amount }, bytesAddress(1), { facts, prices });
    return outcome.ok ? outcome.approval.input : outcome.refusal;
  };
  const TEN = { token: 'USDC', maxAmount: AMOUNT };

  it('is converted here, at a dollar and a rupee rate inside their bands', () => {
    expect(approve({ value: '900', unit: 'inr' })).toEqual(TEN);
    expect(approve({ value: '10', unit: 'usd' })).toEqual(TEN);
    // The server's amount for ₹900 is compared, never taken.
    expect(approve({ value: '901', unit: 'inr' })).toEqual({
      kind: 'mismatch',
      mismatch: 'amount',
    });
  });

  it('is refused at a price or a rate no honest server would send', () => {
    const outOfBand = { kind: 'valuation', reason: 'rate_out_of_band' };
    const cheap = { ...PRICES, usdPrices: { ...PRICES.usdPrices, USDC: 0.5 } };
    expect(approve({ value: '900', unit: 'inr' }, cheap)).toEqual(outOfBand);
    expect(approve({ value: '10', unit: 'usd' }, cheap)).toEqual(outOfBand);
    const unpriced = { ...PRICES, usdPrices: { ...PRICES.usdPrices, USDC: null } };
    expect(approve({ value: '10', unit: 'usd' }, unpriced)).toEqual(outOfBand);
    const weakRupee = { ...PRICES, inrPerUsd: 900 };
    expect(approve({ value: '900', unit: 'inr' }, weakRupee)).toEqual(outOfBand);
    // Dollars don't use the rupee's rate.
    expect(approve({ value: '10', unit: 'usd' }, weakRupee)).toEqual(TEN);
  });

  it('is refused for SOL, which has no fixed price', () => {
    const sol = { from: 'SOL', to: 'USDC' } as const;
    expect(approve({ value: '900', unit: 'inr' }, PRICES, sol)).toEqual({
      kind: 'valuation',
      reason: 'token_not_pegged',
    });
  });
});
