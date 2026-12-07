// Refilling the trade role's total (the "monthly budget") without touching
// its daily window. Swig's update has four operations: replace all actions,
// add actions, remove actions by type, remove actions by index. The last
// three keep the other actions' bytes, counters included, but run them through
// the replace-all path, which re-checks every action's layout as if it were
// new. A trade role's daily limit passes only if its counter equals its cap
// and its last_reset is 0, so once the trade role has spent, only replace-all
// works, and it restarts the daily window too. A pay role's contact limits
// accept any counter at or below the cap, so partial updates keep working
// there and keep the counters.

import { beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSwigState,
  encodeActions,
  getSignInstruction,
  getUpdateRoleInstruction,
  Permission,
  SwigErrorCode,
  type SwigAction,
} from '../src';
import { getTransferInstruction } from '@solana-program/token';
import {
  addRole,
  DEFAULT_TRADE,
  defaultTradeActions,
  DOLLAR,
  expectOk,
  expectRefused,
  makeAllowance,
  TEST_WINDOW,
  makeContacts,
  defaultPayActions,
  type Allowance,
} from './harness/allowance';
import { UpdateOperation, updateRole } from './harness/raw';
import { makePool, standinSwap, type Pool } from './harness/standin';
import { accountData, send } from './harness/svm';
import { OTHER, USDC, USDT } from './harness/tokens';

let a: Allowance;
let pool: Pool;

beforeEach(async () => {
  a = await makeAllowance();
  pool = await makePool(a.svm);
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
  a.svm.warpToSlot(3n * TEST_WINDOW + 10n);
});

function spendUsdc(amount: bigint) {
  const swap = standinSwap({
    pool,
    user: a.swig.wallet,
    inMint: USDC,
    outMint: USDT,
    from: a.wallet.usdc,
    to: a.wallet.usdt,
    amountIn: amount,
    amountOut: amount,
  });
  const ix = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId: 1,
    authority: a.device,
    inner: [swap],
  });
  return send(a.svm, a.device, [ix]);
}

const target = () => ({
  config: a.swig.config,
  wallet: a.swig.wallet,
  roleId: 0,
  targetRoleId: 1,
  signer: a.main.address,
});

/** Swap every TokenLimit for a fresh total of `total`, keeping the rest. */
function refillTotalsOnly(total: bigint) {
  const totals: SwigAction[] = DEFAULT_TRADE.caps.map((cap) => ({
    kind: 'tokenLimit',
    mint: cap.mint,
    amount: total,
  }));
  return send(a.svm, a.main, [
    updateRole(target(), UpdateOperation.RemoveByType, Uint8Array.from([Permission.TokenLimit])),
    updateRole(target(), UpdateOperation.AddActions, encodeActions(totals)),
  ]);
}

function usdcLimits() {
  const actions = decodeSwigState(accountData(a.svm, a.swig.config)).roles[1]?.actions ?? [];
  return actions.filter((x) => 'mint' in x && x.mint === USDC);
}

describe('refilling the total', () => {
  it('works without touching the window while the role has never spent', async () => {
    expectOk(await refillTotalsOnly(40n * DOLLAR));
    expect(usdcLimits()).toMatchObject([
      { kind: 'tokenRecurringLimit', current: 10n * DOLLAR },
      { kind: 'tokenLimit', remaining: 40n * DOLLAR },
    ]);
    // The same two partial operations the next test sees refused, on a fresh role.
    const extra = encodeActions([{ kind: 'tokenLimit', mint: OTHER, amount: 1n }]);
    expectOk(await send(a.svm, a.main, [updateRole(target(), UpdateOperation.AddActions, extra)]));
    const last = Uint8Array.from([7, 0]);
    expectOk(
      await send(a.svm, a.main, [updateRole(target(), UpdateOperation.RemoveByIndex, last)]),
    );
  });

  it('is refused by every partial update once the role has spent', async () => {
    expectOk(await spendUsdc(DOLLAR));
    expectRefused(await refillTotalsOnly(40n * DOLLAR), { builtin: 'InvalidInstructionData' });
    const byIndex = updateRole(target(), UpdateOperation.RemoveByIndex, Uint8Array.from([2, 0]));
    expectRefused(await send(a.svm, a.main, [byIndex]), { builtin: 'InvalidInstructionData' });
    const extra = encodeActions([{ kind: 'tokenLimit', mint: OTHER, amount: 1n }]);
    const add = updateRole(target(), UpdateOperation.AddActions, extra);
    expectRefused(await send(a.svm, a.main, [add]), { builtin: 'InvalidInstructionData' });
  });

  it('works only as replace-all, which also hands back a full daily cap at once', async () => {
    expectOk(await spendUsdc(10n * DOLLAR));
    expectRefused(await spendUsdc(DOLLAR), { builtin: 'InsufficientFunds' });
    const refill = getUpdateRoleInstruction({
      swig: a.swig.config,
      payer: a.main,
      actingRoleId: 0,
      actingAuthority: a.main,
      roleId: 1,
      actions: defaultTradeActions(),
    });
    expectOk(await send(a.svm, a.main, [refill]));
    // Same window, same slot: another full daily cap.
    expectOk(await spendUsdc(10n * DOLLAR));
    expect(usdcLimits()).toMatchObject([
      { kind: 'tokenRecurringLimit', current: 0n },
      { kind: 'tokenLimit', remaining: 15n * DOLLAR },
    ]);
  });
});

describe('updating the pay role', () => {
  it('adds a contact after the role has spent, keeping the other counters', async () => {
    const contacts = await makeContacts(a.svm, 4);
    const [first, , , fourth] = contacts;
    if (first === undefined || fourth === undefined) {
      throw new Error('contacts missing');
    }
    expectOk(await addRole(a, a.device.address, await defaultPayActions(contacts.slice(0, 3))));
    const pay = (to: typeof first.usdc, amount: bigint) =>
      send(a.svm, a.device, [
        getSignInstruction({
          swig: a.swig.config,
          wallet: a.swig.wallet,
          roleId: 2,
          authority: a.device,
          inner: [
            getTransferInstruction({
              source: a.wallet.usdc,
              destination: to,
              authority: a.swig.wallet,
              amount,
            }),
          ],
        }),
      ]);
    expectOk(await pay(first.usdc, 3n * DOLLAR));
    const added = encodeActions([
      {
        kind: 'tokenRecurringDestinationLimit',
        mint: USDC,
        destination: fourth.usdc,
        amount: 5n * DOLLAR,
        window: TEST_WINDOW,
      },
    ]);
    const update = updateRole({ ...target(), targetRoleId: 2 }, UpdateOperation.AddActions, added);
    expectOk(await send(a.svm, a.main, [update]));
    const limits = (
      decodeSwigState(accountData(a.svm, a.swig.config)).roles[2]?.actions ?? []
    ).filter((x) => x.kind === 'tokenRecurringDestinationLimit');
    expect(limits.map((l) => ('current' in l ? l.current : -1n))).toEqual([
      2n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
    ]);
    expectRefused(await pay(first.usdc, 3n * DOLLAR), {
      custom: SwigErrorCode.PermissionDeniedRecurringTokenDestinationLimitExceeded,
    });
    expectOk(await pay(fourth.usdc, 5n * DOLLAR));
  });
});
