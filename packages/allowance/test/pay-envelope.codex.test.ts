import { expect, it } from 'vitest';

import { checkAllowanceOutcome, checkAllowanceTransaction, planPay } from '../src';
import { expectOk } from './harness/allowance';
import { setUpBeta } from './harness/beta';
import { runAndObserve, sendingPlanned } from './harness/observe';
import { decodePlanned, expectPlanned } from './harness/plan';
import { ata, USDC } from './harness/tokens';

it.each([
  { unitLimit: 1_000_000, unitPrice: 50_000n, priorityFee: 50_000n },
  { unitLimit: 999_999, unitPrice: 1n, priorityFee: 1n },
])('checks a one-unit payment at exactly $priorityFee lamports priority', async (budget) => {
  const { svm, plan, device, contacts } = await setUpBeta({ contacts: 1 });
  const contact = contacts[0]?.owner.address;
  if (!contact || plan.roleIds.pay === null) throw new Error('Missing pay fixture');
  const { wallet, config } = plan.accounts;
  const terms = {
    config,
    device: device.address,
    roleId: plan.roleIds.pay,
    mint: USDC,
    decimals: 6,
    contact,
    amount: 1n,
  };
  const expected = { kind: 'pay' as const, ...terms, maxPriorityFeeLamports: budget.priorityFee };
  const planned = expectPlanned(await planPay({ ...terms, computeBudget: budget }));
  const decoded = await decodePlanned(svm, planned);
  expect(decoded.version).toBe(0);
  expect(decoded.lookupTables).toEqual([]);
  expect(decoded.signers).toEqual([{ address: device.address, signed: false, writable: true }]);
  const source = await ata(wallet, USDC);
  const destination = await ata(contact, USDC);
  const writable = decoded.accounts.filter((a) => a.writable).map((a) => a.address);
  expect(new Set(writable)).toEqual(new Set([device.address, config, wallet, source, destination]));
  const checked = await checkAllowanceTransaction(decoded, expected);
  if (!checked.ok) expect.fail(checked.reason);
  expect(checked.value.computeBudget).toEqual(budget);
  expect(checked.value.inner.accounts).toEqual([
    { address: source, writable: true, signer: false },
    { address: USDC, writable: false, signer: false },
    { address: destination, writable: true, signer: false },
    { address: wallet, writable: true, signer: true },
  ]);
  const { outcome, observed } = await runAndObserve({
    svm,
    send: sendingPlanned(svm, planned, device),
    decoded,
    wallet,
    tokenAccounts: [source],
    budget,
  });
  expectOk(outcome);
  expect(await checkAllowanceOutcome(observed, expected)).toEqual({
    ok: true,
    value: { spent: 1n, received: 1n, deviceFee: 5_000n + budget.priorityFee },
  });
});
