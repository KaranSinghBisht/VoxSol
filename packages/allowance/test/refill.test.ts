// Refilling the trade role's total (the "monthly budget"). Swig's update has
// four operations: replace all actions, add actions, remove actions by type,
// remove actions by index. The last three keep the other actions' bytes,
// counters included, so a total can be refilled without restarting the daily
// window. Builds before 10 December 2026 checked those kept bytes as if they
// were new, and so refused all three once a trade role had spent.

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

/** Add an action to the role, then take it off again by its index. */
async function addAndRemoveOne() {
  const extra = encodeActions([{ kind: 'tokenLimit', mint: OTHER, amount: 1n }]);
  expectOk(await send(a.svm, a.main, [updateRole(target(), UpdateOperation.AddActions, extra)]));
  const last = Uint8Array.from([7, 0]);
  expectOk(await send(a.svm, a.main, [updateRole(target(), UpdateOperation.RemoveByIndex, last)]));
}

describe('refilling the total', () => {
  it('leaves the window alone while the role has never spent', async () => {
    expectOk(await refillTotalsOnly(40n * DOLLAR));
    expect(usdcLimits()).toMatchObject([
      { kind: 'tokenRecurringLimit', current: 10n * DOLLAR },
      { kind: 'tokenLimit', remaining: 40n * DOLLAR },
    ]);
    await addAndRemoveOne();
  });

  it('leaves what the window has counted alone once the role has spent', async () => {
    expectOk(await spendUsdc(DOLLAR));
    expectOk(await refillTotalsOnly(40n * DOLLAR));
    await addAndRemoveOne();
    expect(usdcLimits()).toMatchObject([
      { kind: 'tokenRecurringLimit', current: 9n * DOLLAR },
      { kind: 'tokenLimit', remaining: 40n * DOLLAR },
    ]);
    expectOk(await spendUsdc(9n * DOLLAR));
    expectRefused(await spendUsdc(DOLLAR), { builtin: 'InsufficientFunds' });
  });

  it('hands back a full daily cap at once when the whole role is replaced', async () => {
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
