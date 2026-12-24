// What the reader says is left. The swap window and the total are two limits
// on one token, and the lower one is what the AI can still spend.

import { describe, expect, it } from 'vitest';

import { JUPITER_PROGRAM_ADDRESS, readAllowance, type SwigAction, type TokenView } from '../src';
import { addRole, DOLLAR, expectOk, makeAllowance, TEST_WINDOW } from './harness/allowance';
import { setUpBeta } from './harness/beta';
import { accountData } from './harness/svm';
import { USDC } from './harness/tokens';

const SLOT = 7n * TEST_WINDOW + 3n;
const window: SwigAction = {
  kind: 'tokenRecurringLimit',
  mint: USDC,
  amount: 3n * DOLLAR,
  window: TEST_WINDOW,
};
const total = (amount: bigint): SwigAction => ({ kind: 'tokenLimit', mint: USDC, amount });

/** A role with these limits, written by the program and read back. */
async function read(limits: readonly SwigAction[]): Promise<TokenView | undefined> {
  const made = await makeAllowance();
  const actions = [{ kind: 'program', programId: JUPITER_PROGRAM_ADDRESS } as const, ...limits];
  expectOk(await addRole(made, made.device.address, actions));
  const view = readAllowance(accountData(made.svm, made.swig.config), SLOT);
  return view.roles.find((role) => role.id === 1)?.tokens[0];
}

describe('what is left now', () => {
  it('is the total when the total is lower, and the window when that is lower', async () => {
    expect(await read([window, total(2n * DOLLAR)])).toMatchObject({
      total: 2n * DOLLAR,
      leftNow: 2n * DOLLAR,
    });
    expect(await read([window, total(9n * DOLLAR)])).toMatchObject({
      total: 9n * DOLLAR,
      leftNow: 3n * DOLLAR,
    });
  });

  it('is the one limit a role has when it has only one', async () => {
    expect(await read([window])).toMatchObject({ total: null, leftNow: 3n * DOLLAR });
    expect(await read([total(2n * DOLLAR)])).toMatchObject({ window: null, leftNow: 2n * DOLLAR });
  });

  it('is nothing once the total is spent, whatever the window still allows', async () => {
    expect(await read([window, total(0n)])).toMatchObject({ total: 0n, leftNow: 0n });
  });
});

describe('when the window started', () => {
  it('is its own boundary for a swap, and the moment it is read for a payment not yet made', async () => {
    const beta = await setUpBeta();
    const data = accountData(beta.svm, beta.plan.accounts.config);
    const [, trade, pay] = readAllowance(data, SLOT).roles;
    expect(trade?.tokens[0]?.window?.windowStart).toBe(7n * TEST_WINDOW);
    expect(pay?.contacts[0]?.window.windowStart).toBe(SLOT);
  });
});
