// The race-free refill: park the role on the main wallet's key, read what is
// left, rewrite and hand it back. Checked on the real program: the device
// cannot spend while the role is parked; the rewrite carries an on-chain
// check that the role is still parked, so a rewrite built from an old read
// fails if the role was handed back in between; the plan refuses a read in
// which the role is not parked; and "tighten" never raises a total.

import { beforeEach, describe, expect, it } from 'vitest';

import {
  getRemoveRoleInstruction,
  planRefillPark,
  planRefillRewrite,
  planTrade,
  readAllowance,
  SwigErrorCode,
  type AllowanceView,
  type RewriteInput,
} from '../src';
import { DOLLAR, expectOk, expectRefused, TEST_WINDOW } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { standinBuild } from './harness/build';
import { expectPlanned, sendPlanned } from './harness/plan';
import { makePool, type Pool } from './harness/standin';
import { accountData, send } from './harness/svm';
import { ata, USDC, USDT } from './harness/tokens';

let beta: Beta;
let pool: Pool;

beforeEach(async () => {
  beta = await setUpBeta();
  beta.svm.warpToSlot(3n * TEST_WINDOW + 10n);
  pool = await makePool(beta.svm);
});

function view(): AllowanceView {
  return readAllowance(accountData(beta.svm, beta.plan.accounts.config), 3n * TEST_WINDOW + 10n);
}

async function spendUsdc(amount: bigint) {
  const wallet = beta.plan.accounts.wallet;
  const build = standinBuild({
    svm: beta.svm,
    pool,
    wallet,
    inMint: USDC,
    outMint: USDT,
    from: await ata(wallet, USDC),
    to: await ata(wallet, USDT),
    amount,
  });
  const planned = expectPlanned(
    await planTrade({
      config: beta.plan.accounts.config,
      device: beta.device.address,
      roleId: 1,
      quote: { inputMint: USDC, outputMint: USDT, inAmount: amount, minOutAmount: amount },
      ...build,
      computeBudget: COMPUTE,
    }),
  );
  return sendPlanned(beta.svm, planned, beta.device);
}

async function park() {
  const planned = expectPlanned(
    planRefillPark({
      config: beta.plan.accounts.config,
      main: beta.main.address,
      roleId: 1,
      computeBudget: COMPUTE,
    }),
  );
  expectOk(await sendPlanned(beta.svm, planned, beta.main));
}

function rewriteInput(read: AllowanceView, change: Partial<RewriteInput> = {}): RewriteInput {
  return {
    config: beta.plan.accounts.config,
    role: 'trade',
    totals: beta.plan.preset.trade.caps.map((c) => ({ mint: c.mint, total: c.total })),
    rule: 'reset',
    computeBudget: COMPUTE,
    view: read,
    preset: beta.plan.preset,
    ...change,
  };
}

function usdc(read: AllowanceView) {
  return read.roles.find((r) => r.id === 1)?.tokens.find((t) => t.mint === USDC);
}

describe('the refill', () => {
  it('cannot be "remove, read what is left, add back": removal deletes the counters', async () => {
    expectOk(await spendUsdc(DOLLAR));
    const remove = getRemoveRoleInstruction({
      swig: beta.plan.accounts.config,
      payer: beta.main,
      actingRoleId: 0,
      actingAuthority: beta.main,
      roleId: 1,
      rentClaimer: beta.main.address,
    });
    expectOk(await send(beta.svm, beta.main, [remove]));
    // Nothing on chain says the device spent a dollar: the role's bytes are gone.
    expect(view().roles.map((r) => r.id)).toEqual([0, 2]);
    expect(usdc(view())).toBeUndefined();
  });

  it('locks the device out while the role is parked, and reads exact counters', async () => {
    expectOk(await spendUsdc(DOLLAR));
    await park();
    expectRefused(await spendUsdc(DOLLAR), { custom: SwigErrorCode.PermissionDenied });
    const total = beta.plan.preset.trade.caps.find((c) => c.mint === USDC)?.total ?? 0n;
    expect(usdc(view())?.total).toBe(total - DOLLAR);
  });

  it('refuses on chain a rewrite built from a read the role has since moved past', async () => {
    await park();
    const read = view();
    const first = expectPlanned(await planRefillRewrite(rewriteInput(read)));
    const stale = expectPlanned(await planRefillRewrite(rewriteInput(read)));
    expectOk(await sendPlanned(beta.svm, first.transaction, beta.main));
    // The role is the device's again, and the device spends.
    expectOk(await spendUsdc(2n * DOLLAR));
    const spentTotal = usdc(view())?.total;
    // The second rewrite would hand the 2 dollars back; its first check stops it.
    const outcome = await sendPlanned(beta.svm, stale.transaction, beta.main);
    expectRefused(outcome, { custom: SwigErrorCode.PermissionDenied });
    expect(outcome.ok ? null : outcome.instruction).toBe(2);
    expect(usdc(view())?.total).toBe(spentTotal);
  });

  it('refuses to plan a rewrite from a read in which the role is not parked', async () => {
    const result = await planRefillRewrite(rewriteInput(view()));
    expect(result).toEqual({ ok: false, refusal: { code: 'role_not_parked' } });
  });

  it('refuses a rewrite when the rest of the allowance is not what was set up', async () => {
    await park();
    const pay = beta.plan.preset.pay;
    const preset = {
      ...beta.plan.preset,
      pay: pay && { ...pay, recipients: pay.recipients.slice(1) },
    };
    const result = await planRefillRewrite(rewriteInput(view(), { preset }));
    expect(result).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
  });

  it('refuses totals that do not cover exactly the role’s tokens', async () => {
    await park();
    const totals = [{ mint: USDC, total: DOLLAR }];
    const result = await planRefillRewrite(rewriteInput(view(), { totals }));
    expect(result).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
  });

  it('refuses pay totals that leave out one of the pay role’s tokens', async () => {
    const parkPay = expectPlanned(
      planRefillPark({
        config: beta.plan.accounts.config,
        main: beta.main.address,
        roleId: 2,
        computeBudget: COMPUTE,
      }),
    );
    expectOk(await sendPlanned(beta.svm, parkPay, beta.main));
    const totals = [{ mint: USDC, total: DOLLAR }];
    const result = await planRefillRewrite(rewriteInput(view(), { role: 'pay', totals }));
    expect(result).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
  });

  it('says when the role is not there any more, and refuses an input that is not one', async () => {
    await park();
    const read = view();
    const gone = { ...read, roles: read.roles.filter((role) => role.id !== 1) };
    expect(await planRefillRewrite(rewriteInput(gone))).toEqual({
      ok: false,
      refusal: { code: 'role_not_found' },
    });
    const bad: Partial<RewriteInput>[] = [
      { totals: [] },
      { totals: [{ mint: USDC, total: 0n }] },
      { config: 'not an address' as RewriteInput['config'] },
    ];
    for (const change of bad) {
      expect(await planRefillRewrite(rewriteInput(read, change))).toEqual({
        ok: false,
        refusal: { code: 'invalid_input' },
      });
    }
  });

  it('refills a role that covers one token', async () => {
    beta = await setUpBeta({ tradeTokens: 1, contacts: 0 });
    beta.svm.warpToSlot(3n * TEST_WINDOW + 10n);
    await park();
    const plan = expectPlanned(await planRefillRewrite(rewriteInput(view())));
    expectOk(await sendPlanned(beta.svm, plan.transaction, beta.main));
    expect(view().roles.find((role) => role.id === 1)?.authority).toBe(beta.device.address);
  });

  it('tightens to what is left when that is lower, and never raises a total', async () => {
    expectOk(await spendUsdc(DOLLAR));
    await park();
    const read = view();
    const left = usdc(read)?.total ?? 0n;
    const totals = beta.plan.preset.trade.caps.map((c) => ({ mint: c.mint, total: c.total * 2n }));
    const plan = expectPlanned(
      await planRefillRewrite(rewriteInput(read, { totals, rule: 'tighten' })),
    );
    expectOk(await sendPlanned(beta.svm, plan.transaction, beta.main));
    expect(usdc(view())?.total).toBe(left);
    expect(plan.preset.trade.caps.find((c) => c.mint === USDC)?.total).toBe(left);
  });

  it('refills the pay role’s totals the same way', async () => {
    const parkPay = expectPlanned(
      planRefillPark({
        config: beta.plan.accounts.config,
        main: beta.main.address,
        roleId: 2,
        computeBudget: COMPUTE,
      }),
    );
    expectOk(await sendPlanned(beta.svm, parkPay, beta.main));
    const totals = (beta.plan.preset.pay?.totals ?? []).map((t) => ({ ...t, total: t.total + 1n }));
    const plan = expectPlanned(
      await planRefillRewrite(rewriteInput(view(), { role: 'pay', totals })),
    );
    expectOk(await sendPlanned(beta.svm, plan.transaction, beta.main));
    const pay = view().roles.find((r) => r.id === 2);
    expect(pay?.authority).toBe(beta.device.address);
    expect(pay?.tokens.map((t) => t.total)).toEqual(totals.map((t) => t.total));
    expect([parkPay.size, plan.transaction.size]).toMatchInlineSnapshot(`
      [
        306,
        1171,
      ]
    `);
  });
});
