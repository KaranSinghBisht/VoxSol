// The main wallet's setup transactions, on the real program: each one passes
// matchesSetupStep for the roles it has added so far, and checkRootLedger
// for the funding the plan's effects state. Rents are the rent-exempt
// minimum of the account's data length, not a copy of the lamport delta.

import { expect, it } from 'vitest';

import { checkRootLedger, matchesPreset, matchesSetupStep, readAllowance } from '../src';
import { expectOk } from './harness/allowance';
import { sendPlanned } from './harness/plan';
import {
  allowanceAccounts,
  expectedSetup,
  observeMain,
  planBeta,
  rolesAdded,
  type PlannedBeta,
} from './harness/root';
import { accountData } from './harness/svm';

async function step(beta: PlannedBeta, index: number, withId: boolean) {
  const tx = beta.plan.transactions[index];
  if (tx === undefined) throw new Error('No transaction ' + String(index));
  const { config, wallet } = beta.plan.accounts;
  const extra = await allowanceAccounts(wallet);
  const run = await observeMain(beta.svm, tx, beta.main, [...extra, beta.input.device]);
  const expected = expectedSetup(beta.svm, tx, run.before, beta.input, config, wallet, withId);
  const ledger = await checkRootLedger(run.observed, expected);
  expect(ledger).toEqual({
    ok: true,
    value: { fee: run.observed.fee.base + run.observed.fee.priority },
  });
  return tx;
}

it('passes every transaction of a beta setup, and the smaller ones', async () => {
  const beta = await planBeta();
  expect(beta.plan.transactions).toHaveLength(3);
  let trade = false;
  let pay = false;
  for (let index = 0; index < beta.plan.transactions.length; index += 1) {
    const tx = await step(beta, index, index === 0);
    const added = rolesAdded(tx.effects);
    trade = trade || added.trade;
    pay = pay || added.pay;
    const match = await matchesSetupStep(
      accountData(beta.svm, beta.plan.accounts.config),
      beta.plan.preset,
      { trade, pay },
    );
    expect(match).toEqual({
      ok: true,
      roles: { trade: trade ? 1 : null, pay: pay ? 2 : null },
    });
  }
  const finished = readAllowance(accountData(beta.svm, beta.plan.accounts.config), 0n);
  expect(await matchesPreset(finished, beta.plan.preset)).toEqual({
    ok: true,
    roles: { trade: 1, pay: 2 },
  });
  expect(
    await matchesSetupStep(accountData(beta.svm, beta.plan.accounts.config), beta.plan.preset, {
      trade: true,
      pay: true,
    }),
  ).toMatchObject({
    ok: true,
  });

  const two = await planBeta({ payMints: ['usdc'] });
  expect(two.plan.transactions).toHaveLength(2);
  for (const [index, tx] of two.plan.transactions.entries()) {
    expect(tx).toBeDefined();
    await step(two, index, false);
  }

  const one = await planBeta({ contacts: 0, tradeTokens: 1 });
  expect(one.plan.transactions).toHaveLength(1);
  await step(one, 0, false);
  const only = readAllowance(accountData(one.svm, one.plan.accounts.config), 0n);
  expect(
    await matchesSetupStep(accountData(one.svm, one.plan.accounts.config), one.plan.preset, {
      trade: true,
      pay: false,
    }),
  ).toMatchObject({
    ok: true,
  });
  expect(await matchesPreset(only, one.plan.preset)).toMatchObject({
    ok: true,
    roles: { pay: null },
  });
});

it('sends the first transaction before the roles exist', async () => {
  const beta = await planBeta();
  const first = beta.plan.transactions[0];
  if (first === undefined) throw new Error('no first transaction');
  expectOk(await sendPlanned(beta.svm, first, beta.main));
  const view = readAllowance(accountData(beta.svm, beta.plan.accounts.config), 0n);
  expect(await matchesPreset(view, beta.plan.preset)).toEqual({
    ok: false,
    difference: { code: 'trade_role_missing' },
  });
  expect(
    await matchesSetupStep(accountData(beta.svm, beta.plan.accounts.config), beta.plan.preset, {
      trade: false,
      pay: false,
    }),
  ).toEqual({
    ok: true,
    roles: { trade: null, pay: null },
  });
  expect(
    await matchesSetupStep(accountData(beta.svm, beta.plan.accounts.config), beta.plan.preset, {
      trade: true,
      pay: false,
    }),
  ).toEqual({
    ok: false,
    difference: { code: 'trade_role_missing' },
  });
});
