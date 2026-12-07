// How the trade role's windows really behave in the program, and a check
// that src/windows.ts (what the app would show the user) predicts the
// program exactly, spend by spend.

import { beforeEach, describe, expect, it } from 'vitest';

import {
  availableAt,
  decodeSwigState,
  getSignInstruction,
  getUpdateRoleInstruction,
  refillSlot,
  spend,
  SwigErrorCode,
  tradeRoleActions,
  type RecurringCounter,
} from '../src';
import {
  addRole,
  DEFAULT_TRADE,
  defaultTradeActions,
  DOLLAR,
  expectOk,
  expectRefused,
  makeAllowance,
  TEST_WINDOW,
  type Allowance,
} from './harness/allowance';
import { makePool, standinSwap, type Pool } from './harness/standin';
import { accountData, send } from './harness/svm';
import { setTokenAccount, USDC, USDT } from './harness/tokens';

let a: Allowance;
let pool: Pool;

beforeEach(async () => {
  a = await makeAllowance();
  pool = await makePool(a.svm);
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
});

function spendUsdc(amount: bigint, slot: bigint) {
  a.svm.warpToSlot(slot);
  const ix = standinSwap({
    pool,
    user: a.swig.wallet,
    inMint: USDC,
    outMint: USDT,
    from: a.wallet.usdc,
    to: a.wallet.usdt,
    amountIn: amount,
    amountOut: amount,
  });
  const sign = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId: 1,
    authority: a.device,
    inner: [ix],
  });
  return send(a.svm, a.device, [sign]);
}

function updateRole(total: bigint) {
  const caps = DEFAULT_TRADE.caps.map((cap) => ({ ...cap, total }));
  const update = getUpdateRoleInstruction({
    swig: a.swig.config,
    payer: a.main,
    actingRoleId: 0,
    actingAuthority: a.main,
    roleId: 1,
    actions: tradeRoleActions({ ...DEFAULT_TRADE, caps }),
  });
  return send(a.svm, a.main, [update]);
}

function usdcCounter(): RecurringCounter & { total: bigint } {
  const state = decodeSwigState(accountData(a.svm, a.swig.config));
  const actions = state.roles.find((r) => r.id === 1)?.actions ?? [];
  const recurring = actions.find((x) => x.kind === 'tokenRecurringLimit' && x.mint === USDC);
  const total = actions.find((x) => x.kind === 'tokenLimit' && x.mint === USDC);
  if (recurring?.kind !== 'tokenRecurringLimit' || total?.kind !== 'tokenLimit') {
    throw new Error('USDC limits missing');
  }
  return { ...recurring, total: total.remaining };
}

describe('fixed windows on the trade role', () => {
  it('aligns windows to slot 0, not to the first spend', async () => {
    expectOk(await spendUsdc(DOLLAR, 3n * TEST_WINDOW + 500n));
    expect(usdcCounter().lastReset).toBe(3n * TEST_WINDOW);
    expect(refillSlot(usdcCounter())).toBe(4n * TEST_WINDOW + 1n);
  });

  it('allows twice the cap across a boundary, two slots apart', async () => {
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW - 1n));
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW + 1n));
    // 20 dollars within 2 slots, against a 10-dollar "daily" cap.
    expect(usdcCounter().total).toBe(5n * DOLLAR);
  });

  it('does not refill on the boundary slot itself (the check is strictly greater)', async () => {
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW - 1n));
    expectRefused(await spendUsdc(DOLLAR, 2n * TEST_WINDOW), { builtin: 'InsufficientFunds' });
    expectOk(await spendUsdc(DOLLAR, 2n * TEST_WINDOW + 1n));
  });

  it('stops at the total once it is spent, whatever the window says', async () => {
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW - 1n));
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW + 1n));
    expectRefused(await spendUsdc(10n * DOLLAR, 5n * TEST_WINDOW), {
      custom: SwigErrorCode.PermissionDeniedInsufficientBalance,
    });
    expectOk(await spendUsdc(5n * DOLLAR, 5n * TEST_WINDOW));
  });

  it('lets the root refill the total, which also restarts the window', async () => {
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW - 1n));
    expectOk(await updateRole(25n * DOLLAR));
    expect(usdcCounter()).toMatchObject({
      current: 10n * DOLLAR,
      lastReset: 0n,
      total: 25n * DOLLAR,
    });
    expectOk(await spendUsdc(10n * DOLLAR, 2n * TEST_WINDOW - 1n));
  });
});

// A fixed pseudo-random walk, so the run is the same every time.
function* walk(seed: number, steps: number): Generator<[bigint, bigint]> {
  let x = seed;
  let slot = 0n;
  for (let i = 0; i < steps; i += 1) {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    slot += BigInt(x % 700);
    yield [slot, BigInt(1 + (x % 6)) * DOLLAR];
  }
}

describe('src/windows.ts against the program', () => {
  it('predicts every accept, refusal, its cause, and the counters over a long walk', async () => {
    // A total small enough that the walk runs into it as well as the window.
    expectOk(await updateRole(120n * DOLLAR));
    setTokenAccount(a.svm, a.wallet.usdc, USDC, a.swig.wallet, 10_000n * DOLLAR);
    let model: RecurringCounter = { ...usdcCounter() };
    let total = usdcCounter().total;
    const causes = { window: 0, total: 0 };
    for (const [slot, amount] of walk(7, 60)) {
      const predicted = spend(model, amount, slot, 'fixed');
      // Every amount is under the cap, so what is available decides alone.
      expect(predicted.ok).toBe(amount <= availableAt(model, slot));
      const outcome = await spendUsdc(amount, slot);
      const where = `slot ${String(slot)}, amount ${String(amount)}`;
      // Swig charges the total first, then the window.
      if (amount > total) {
        causes.total += 1;
        expectRefused(outcome, { custom: SwigErrorCode.PermissionDeniedInsufficientBalance });
      } else if (!predicted.ok) {
        causes.window += 1;
        expectRefused(outcome, { builtin: 'InsufficientFunds' });
      } else {
        expect(outcome.ok, where).toBe(true);
        model = predicted.next;
        total -= amount;
      }
      expect(usdcCounter(), where).toMatchObject({
        current: model.current,
        lastReset: model.lastReset,
        total,
      });
    }
    // The walk must reach both kinds of refusal to mean anything.
    expect(causes.window).toBeGreaterThan(2);
    expect(causes.total).toBeGreaterThan(2);
  });
});
