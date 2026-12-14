import { expect, it } from 'vitest';

import { decodeSwigState, planPay, planTrade } from '../src';
import { DOLLAR, expectOk, TEST_WINDOW } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { standinBuild } from './harness/build';
import { expectPlanned, sendPlanned } from './harness/plan';
import { makePool } from './harness/standin';
import { accountData } from './harness/svm';
import { ata, lamportsOf, tokenBalance, USDC, USDT } from './harness/tokens';

function roles({ svm, plan }: Beta) {
  return decodeSwigState(accountData(svm, plan.accounts.config)).roles;
}

async function mainBalances({ svm, main }: Beta) {
  return [
    lamportsOf(svm, main.address),
    tokenBalance(svm, await ata(main.address, USDC)),
    tokenBalance(svm, await ata(main.address, USDT)),
  ];
}

async function tradeAtLimit({ svm, plan, device }: Beta) {
  const { wallet, config } = plan.accounts;
  const amount = 3n * DOLLAR;
  const build = standinBuild({
    svm,
    pool: await makePool(svm),
    wallet,
    inMint: USDC,
    outMint: USDT,
    from: await ata(wallet, USDC),
    to: await ata(wallet, USDT),
    amount,
  });
  const transaction = expectPlanned(
    await planTrade({
      config,
      device: device.address,
      roleId: plan.roleIds.trade,
      quote: { inputMint: USDC, outputMint: USDT, inAmount: amount, minOutAmount: amount },
      ...build,
      computeBudget: COMPUTE,
    }),
  );
  expectOk(await sendPlanned(svm, transaction, device));
}

it('keeps pay absent when setup gives the device only a trade window', async () => {
  const beta = await setUpBeta({ contacts: 0 });
  const main = await mainBalances(beta);
  const initial = roles(beta);
  expect(initial.map((role) => role.id)).toEqual([0, 1]);
  await tradeAtLimit(beta);
  const final = roles(beta);
  expect(final.map((role) => role.id)).toEqual([0, 1]);
  expect(final[0]).toEqual(initial[0]);
  expect(final[1]?.actions).toContainEqual(
    expect.objectContaining({ kind: 'tokenRecurringLimit', mint: USDC, current: 0n }),
  );
  expect(await mainBalances(beta)).toEqual(main);
});

it('charges exact USDC windows independently with both roles on the same key', async () => {
  const beta = await setUpBeta();
  const { svm, plan, device, contacts } = beta;
  const contact = contacts[0]?.owner.address;
  if (!contact || plan.roleIds.pay === null) throw new Error('Missing pay fixture');
  svm.warpToSlot(4n * TEST_WINDOW + 5n);
  const main = await mainBalances(beta);
  const initial = roles(beta);
  await tradeAtLimit(beta);
  const traded = roles(beta);
  expect(traded[2]).toEqual(initial[2]);
  expect(traded[1]?.actions).toContainEqual(
    expect.objectContaining({ kind: 'tokenRecurringLimit', mint: USDC, current: 0n }),
  );
  const payment = expectPlanned(
    await planPay({
      config: plan.accounts.config,
      device: device.address,
      roleId: plan.roleIds.pay,
      mint: USDC,
      decimals: 6,
      contact,
      amount: 2n * DOLLAR,
      computeBudget: COMPUTE,
    }),
  );
  expectOk(await sendPlanned(svm, payment, device));
  const final = roles(beta);
  expect(final[0]).toEqual(initial[0]);
  expect(final[1]).toEqual(traded[1]);
  expect(final[2]?.actions).toContainEqual(
    expect.objectContaining({
      kind: 'tokenRecurringDestinationLimit',
      mint: USDC,
      destination: await ata(contact, USDC),
      current: 0n,
    }),
  );
  expect(tokenBalance(svm, await ata(contact, USDC))).toBe(2n * DOLLAR);
  expect(tokenBalance(svm, await ata(plan.accounts.wallet, USDC))).toBe(5n * DOLLAR);
  expect(await mainBalances(beta)).toEqual(main);
});
