// One swap all the way: planned, checked, run by the real Swig program and the
// stand-in at Jupiter's address, and checked again by what it changed. The
// other tests look at one of these steps at a time.

import type { Address } from '@solana/kit';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  checkAllowanceOutcome,
  checkAllowanceTransaction,
  planTrade,
  type ExpectedAllowanceTransaction,
} from '../src';
import { DOLLAR, TEST_WINDOW } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { asBuildInstruction } from './harness/build';
import { setLookupTable } from './harness/lookup';
import { runAndObserve, sendingPlanned } from './harness/observe';
import { decodePlanned, expectPlanned } from './harness/plan';
import { defaultRoute, route, type RouteFields } from './harness/route';
import { makePool, moveMarket, poolFor, type Pool } from './harness/standin';
import { PRIORITY_FEE } from './harness/svm';
import { ata, tokenBalance, USDC, USDT } from './harness/tokens';

const TABLE = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' as Address;
/** One dollar for 0.9998, less 10 bps of slippage, rounded down. */
const SURE = 998_800n;

let beta: Beta;
let pool: Pool;
let wallet: Address;
let held: { readonly usdc: Address; readonly usdt: Address };
let fields: RouteFields;
beforeEach(async () => {
  beta = await setUpBeta();
  beta.svm.warpToSlot(4n * TEST_WINDOW + 5n);
  pool = await makePool(beta.svm);
  wallet = beta.plan.accounts.wallet;
  held = { usdc: await ata(wallet, USDC), usdt: await ata(wallet, USDT) };
  const accounts = { source: held.usdc, destination: held.usdt };
  fields = {
    ...defaultRoute({ wallet, ...accounts, sourceMint: USDC, destinationMint: USDT }),
    inAmount: DOLLAR,
    quotedOutAmount: 999_800n,
    slippageBps: 10,
    pools: poolFor(pool, USDC, USDT),
  };
});

const approved = (): ExpectedAllowanceTransaction => ({
  kind: 'trade',
  config: beta.plan.accounts.config,
  device: beta.device.address,
  roleId: 1,
  maxPriorityFeeLamports: PRIORITY_FEE,
  inputMint: USDC,
  outputMint: USDT,
  maxInAmount: DOLLAR,
  minOutAmount: SURE,
});

/** Plans it as the app does, and checks it as the app does before anything is signed. */
async function checked() {
  const addressLookupTables = setLookupTable(beta.svm, TABLE, fields.pools);
  const planned = expectPlanned(
    await planTrade({
      config: beta.plan.accounts.config,
      device: beta.device.address,
      roleId: 1,
      quote: { inputMint: USDC, outputMint: USDT, inAmount: DOLLAR, minOutAmount: SURE },
      instructions: {
        setup: [],
        swap: asBuildInstruction(route(fields), [wallet]),
        cleanup: null,
        other: [],
      },
      addressLookupTables,
      computeBudget: COMPUTE,
    }),
  );
  const decoded = await decodePlanned(beta.svm, planned, addressLookupTables);
  expect(await checkAllowanceTransaction(decoded, approved())).toMatchObject({ ok: true });
  return { decoded, send: sendingPlanned(beta.svm, planned, beta.device) };
}

/** Sends it, and checks what it did. */
async function lands(): Promise<void> {
  const { observed } = await runAndObserve({
    ...(await checked()),
    svm: beta.svm,
    wallet,
    tokenAccounts: [held.usdc, held.usdt],
  });
  expect(await checkAllowanceOutcome(observed, approved())).toMatchObject({ ok: true });
}

const balances = () => [
  tokenBalance(beta.svm, held.usdc),
  tokenBalance(beta.svm, held.usdt),
  tokenBalance(beta.svm, pool.accounts[USDC] as Address),
];

describe('a swap, from the plan to what it changed', () => {
  it('takes what was approved and gives at least what was promised', async () => {
    const [usdc = 0n, usdt = 0n, theirs = 0n] = balances();
    await lands();
    expect(balances()).toEqual([usdc - DOLLAR, usdt + 999_800n, theirs + DOLLAR]);
  });

  it('still lands when the market moves less than the slippage, for what is left of it', async () => {
    moveMarket(beta.svm, pool, 9);
    const [, usdt = 0n] = balances();
    await lands();
    expect(balances()[1]).toBeGreaterThanOrEqual(usdt + SURE);
    expect(balances()[1]).toBeLessThan(usdt + 999_800n);
  });

  it('moves nothing when the market moves more', async () => {
    moveMarket(beta.svm, pool, 11);
    const untouched = balances();
    // Nothing is wrong with the transaction itself: its own floor is what stops it.
    const { send } = await checked();
    expect(await send()).toMatchObject({ ok: false });
    expect(balances()).toEqual(untouched);
  });
});
