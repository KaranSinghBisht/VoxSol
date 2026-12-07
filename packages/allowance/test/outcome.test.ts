// checkAllowanceOutcome against what really happened: each transaction runs
// on the Swig program in LiteSVM, its balance changes are read back and
// observed with @voxsol/solana's observeChange, as the browser will from a
// simulation. A payment the static check passed is followed through to the
// contact's account. Swaps run through the stand-in at Jupiter's address,
// which the static check refuses (its data is not a Jupiter route), so for
// swaps this is the outcome check alone.

import { generateKeyPairSigner, type Address } from '@solana/kit';
import type { ObservedChange } from '@voxsol/solana/observe';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  checkAllowanceOutcome,
  checkAllowanceTransaction,
  planPay,
  planTrade,
  type ExpectedAllowanceTransaction,
} from '../src';
import { DOLLAR, expectOk, SOL, TEST_WINDOW } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { standinBuild } from './harness/build';
import { runAndObserve } from './harness/observe';
import { decodePlanned, expectPlanned } from './harness/plan';
import { makePool, type Pool } from './harness/standin';
import { PRIORITY_FEE } from './harness/svm';
import { ata, fundAta, tokenBalance, USDC, USDT, WSOL } from './harness/tokens';

let beta: Beta;
let pool: Pool;
let wallet: Address;
let own: Address[];

beforeEach(async () => {
  beta = await setUpBeta();
  beta.svm.warpToSlot(4n * TEST_WINDOW + 5n);
  pool = await makePool(beta.svm);
  wallet = beta.plan.accounts.wallet;
  own = [await ata(wallet, WSOL), await ata(wallet, USDC), await ata(wallet, USDT)];
});

const common = () => ({
  config: beta.plan.accounts.config,
  device: beta.device.address,
  maxPriorityFeeLamports: PRIORITY_FEE,
});

function payExpected(amount: bigint): ExpectedAllowanceTransaction & { kind: 'pay' } {
  return {
    ...common(),
    kind: 'pay',
    roleId: 2,
    mint: USDC,
    decimals: 6,
    contact: beta.contacts[0]?.owner.address ?? wallet,
    amount,
  };
}

function tradeExpected(input: Address, output: Address, amount: bigint) {
  return {
    ...common(),
    kind: 'trade',
    roleId: 1,
    inputMint: input,
    outputMint: output,
    maxInAmount: amount,
    minOutAmount: amount,
  } satisfies ExpectedAllowanceTransaction;
}

async function pay(amount: bigint) {
  const planned = expectPlanned(
    await planPay({
      config: beta.plan.accounts.config,
      device: beta.device.address,
      roleId: 2,
      mint: USDC,
      decimals: 6,
      contact: beta.contacts[0]?.owner.address ?? wallet,
      amount,
      computeBudget: COMPUTE,
    }),
  );
  const decoded = await decodePlanned(beta.svm, planned);
  const contactAccount = await ata(beta.contacts[0]?.owner.address ?? wallet, USDC);
  const run = { svm: beta.svm, planned, signer: beta.device, decoded, wallet };
  return { decoded, ...(await runAndObserve({ ...run, tokenAccounts: [...own, contactAccount] })) };
}

interface Swap {
  readonly inMint: Address;
  readonly outMint: Address;
  readonly amount: bigint;
  readonly to?: Address;
}

async function swap(s: Swap) {
  const build = standinBuild({
    svm: beta.svm,
    pool,
    wallet,
    inMint: s.inMint,
    outMint: s.outMint,
    from: await ata(wallet, s.inMint),
    to: s.to ?? (await ata(wallet, s.outMint)),
    amount: s.amount,
  });
  const planned = expectPlanned(
    await planTrade({
      config: beta.plan.accounts.config,
      device: beta.device.address,
      roleId: 1,
      quote: {
        inputMint: s.inMint,
        outputMint: s.outMint,
        inAmount: s.amount,
        minOutAmount: s.amount,
      },
      ...build,
      computeBudget: COMPUTE,
    }),
  );
  const decoded = await decodePlanned(beta.svm, planned, build.addressLookupTables);
  return runAndObserve({
    svm: beta.svm,
    planned,
    signer: beta.device,
    decoded,
    wallet,
    tokenAccounts: own,
  });
}

describe('checkAllowanceOutcome', () => {
  it('a payment the static check passed does exactly that on the program', async () => {
    const amount = (3n * DOLLAR) / 2n;
    const contactAccount = await ata(beta.contacts[0]?.owner.address ?? wallet, USDC);
    const contactBefore = tokenBalance(beta.svm, contactAccount);
    const { decoded, outcome, observed } = await pay(amount);
    expect((await checkAllowanceTransaction(decoded, payExpected(amount))).ok).toBe(true);
    expectOk(outcome);
    expect(tokenBalance(beta.svm, contactAccount) - contactBefore).toBe(amount);
    expect(await checkAllowanceOutcome(observed, payExpected(amount))).toEqual({
      ok: true,
      value: { spent: amount, received: amount, deviceFee: 5_000n + PRIORITY_FEE },
    });
    expect(await checkAllowanceOutcome(observed, payExpected(amount + 1n))).toEqual({
      ok: false,
      reason: 'wrong_amount',
    });
  });

  it('a swap: the input drops by no more than approved and the output rises by at least the minimum', async () => {
    const { outcome, observed } = await swap({ inMint: USDC, outMint: USDT, amount: DOLLAR });
    expectOk(outcome);
    expect(await checkAllowanceOutcome(observed, tradeExpected(USDC, USDT, DOLLAR))).toEqual({
      ok: true,
      value: { spent: DOLLAR, received: DOLLAR, deviceFee: 5_000n + PRIORITY_FEE },
    });
    const greedy = { ...tradeExpected(USDC, USDT, DOLLAR), maxInAmount: DOLLAR - 1n };
    expect(await checkAllowanceOutcome(observed, greedy)).toEqual({
      ok: false,
      reason: 'input_too_high',
    });
    const short = { ...tradeExpected(USDC, USDT, DOLLAR), minOutAmount: DOLLAR + 1n };
    expect(await checkAllowanceOutcome(observed, short)).toEqual({
      ok: false,
      reason: 'output_too_low',
    });
  });

  it('refuses a swap whose output went to someone else, which Swig let through', async () => {
    const stranger = (await generateKeyPairSigner()).address;
    const theirs = await fundAta(beta.svm, stranger, USDT, 0n);
    const { outcome, observed } = await swap({
      inMint: USDC,
      outMint: USDT,
      amount: DOLLAR,
      to: theirs,
    });
    expectOk(outcome);
    expect(tokenBalance(beta.svm, theirs)).toBe(DOLLAR);
    expect(await checkAllowanceOutcome(observed, tradeExpected(USDC, USDT, DOLLAR))).toEqual({
      ok: false,
      reason: 'output_too_low',
    });
  });

  it('refuses when another of the allowance’s tokens leaves', async () => {
    const { observed } = await swap({ inMint: USDT, outMint: WSOL, amount: DOLLAR });
    // Approved: USDC for wrapped SOL. What happened: USDT left.
    expect(await checkAllowanceOutcome(observed, tradeExpected(USDC, WSOL, DOLLAR))).toEqual({
      ok: false,
      reason: 'unexpected_movement',
    });
  });

  it('refuses a device fee over the approved priority fee', async () => {
    const { observed } = await pay(DOLLAR);
    const tight = { ...payExpected(DOLLAR), maxPriorityFeeLamports: PRIORITY_FEE - 1n };
    expect(await checkAllowanceOutcome(observed, tight)).toEqual({
      ok: false,
      reason: 'fee_too_high',
    });
  });

  it('refuses authority changes, closed accounts, rent moving, a missing account and a bad approval', async () => {
    const { observed } = await pay(DOLLAR);
    const expected = payExpected(DOLLAR);
    const deposits = { ...observed.deposits, intoOwnAccounts: SOL / 1_000n };
    const cases: [ObservedChange, ExpectedAllowanceTransaction, string][] = [
      [
        { ...observed, authorityChanges: [{ address: wallet, change: 'delegate' }] },
        expected,
        'authority_changed',
      ],
      [
        { ...observed, closedAccounts: [{ address: wallet, mint: null }] },
        expected,
        'account_closed',
      ],
      [{ ...observed, deposits }, expected, 'unexpected_movement'],
      [
        { ...observed, accounts: observed.accounts.filter((a) => a.address !== own[1]) },
        expected,
        'account_not_observed',
      ],
      [{ ...observed, fee: { ...observed.fee, payer: wallet } }, expected, 'fee_payer'],
      [
        {
          ...observed,
          accounts: observed.accounts.filter((a) => a.address !== beta.device.address),
        },
        expected,
        'account_not_observed',
      ],
      [observed, { ...expected, amount: 0n }, 'invalid_approval'],
    ];
    for (const [change, approval, reason] of cases) {
      expect(await checkAllowanceOutcome(change, approval), reason).toEqual({ ok: false, reason });
    }
  });
});
