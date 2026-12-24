// One allowance through its whole life, every step built by a plan and run
// on the real program, and the reader checked against the account after each
// step: setup, a trade, a payment, a refill, a new device, Stop AI from the
// device, and Move AI funds home.

import { generateKeyPairSigner, type KeyPairSigner } from '@solana/kit';
import { describe, expect, it } from 'vitest';

import {
  matchesPreset,
  planMoveHome,
  planPay,
  planRefillPark,
  planRefillRewrite,
  planReplaceDevice,
  planStopAi,
  planTrade,
  readAllowance,
  SwigErrorCode,
  WRAPPED_SOL_MINT,
  type AllowancePreset,
  type AllowanceView,
} from '../src';
import { DOLLAR, expectOk, expectRefused, SOL, TEST_WINDOW } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { standinBuild } from './harness/build';
import { expectPlanned, sendPlanned } from './harness/plan';
import { makePool, type Pool } from './harness/standin';
import { accountData } from './harness/svm';
import { ata, lamportsOf, tokenBalance, USDC, USDT } from './harness/tokens';

const SLOT = 5n * TEST_WINDOW + 400n;

function view(beta: Beta, slot = SLOT): AllowanceView {
  return readAllowance(accountData(beta.svm, beta.plan.accounts.config), slot);
}

function tokenOf(v: AllowanceView, roleId: number, mint: string) {
  return v.roles.find((r) => r.id === roleId)?.tokens.find((t) => t.mint === mint);
}

async function swapUsdc(beta: Beta, pool: Pool, device: KeyPairSigner, amount: bigint) {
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
      device: device.address,
      roleId: 1,
      quote: { inputMint: USDC, outputMint: USDT, inAmount: amount, minOutAmount: amount },
      ...build,
      computeBudget: COMPUTE,
    }),
  );
  return { planned, outcome: await sendPlanned(beta.svm, planned, device) };
}

async function payContact(beta: Beta, device: KeyPairSigner, amount: bigint) {
  const planned = expectPlanned(
    await planPay({
      config: beta.plan.accounts.config,
      device: device.address,
      roleId: 2,
      mint: USDC,
      decimals: 6,
      contact: beta.contacts[0]?.owner.address ?? USDC,
      amount,
      computeBudget: COMPUTE,
    }),
  );
  return { planned, outcome: await sendPlanned(beta.svm, planned, device) };
}

async function refill(beta: Beta, preset: AllowancePreset): Promise<AllowancePreset> {
  const config = beta.plan.accounts.config;
  const park = expectPlanned(
    planRefillPark({ config, main: beta.main.address, roleId: 1, computeBudget: COMPUTE }),
  );
  expectOk(await sendPlanned(beta.svm, park, beta.main));
  const parked = view(beta);
  expect(await matchesPreset(parked, preset)).toEqual({
    ok: false,
    difference: { code: 'device_key', roleId: 1 },
  });
  // While parked, the device cannot trade: its key no longer holds role 1.
  const pool = await makePool(beta.svm);
  expectRefused((await swapUsdc(beta, pool, beta.device, DOLLAR)).outcome, {
    custom: SwigErrorCode.PermissionDenied,
  });
  const totals = preset.trade.caps.map((c) => ({ mint: c.mint, total: c.total }));
  const rewrite = expectPlanned(
    await planRefillRewrite({
      config,
      role: 'trade',
      totals,
      rule: 'reset',
      computeBudget: COMPUTE,
      view: parked,
      preset,
    }),
  );
  expectOk(await sendPlanned(beta.svm, rewrite.transaction, beta.main));
  expect([park.size, rewrite.transaction.size]).toMatchInlineSnapshot(`
    [
      306,
      811,
    ]
  `);
  return rewrite.preset;
}

describe('an allowance from setup to home', () => {
  it('reads back what each plan did', async () => {
    const beta = await setUpBeta();
    const { svm, plan } = beta;
    svm.warpToSlot(SLOT);
    let preset = plan.preset;
    expect(await matchesPreset(view(beta), preset)).toEqual({
      ok: true,
      roles: { trade: 1, pay: 2 },
    });

    // A trade: 1 USDC leaves, charged to the USDC window and total.
    const pool = await makePool(svm);
    const trade = await swapUsdc(beta, pool, beta.device, DOLLAR);
    expectOk(trade.outcome);
    const usdcTotal = preset.trade.caps.find((c) => c.mint === USDC)?.total ?? 0n;
    expect(tokenOf(view(beta), 1, USDC)).toEqual({
      mint: USDC,
      window: {
        rule: 'fixed',
        windowSlots: TEST_WINDOW,
        limit: 3n * DOLLAR,
        spent: DOLLAR,
        available: 2n * DOLLAR,
        windowStart: 5n * TEST_WINDOW,
        refillsAt: 6n * TEST_WINDOW + 1n,
      },
      total: usdcTotal - DOLLAR,
      leftNow: 2n * DOLLAR,
      risesAt: 6n * TEST_WINDOW + 1n,
    });
    expect((await matchesPreset(view(beta), preset)).ok).toBe(true);

    // A payment: 1.5 USDC to the first contact, against its cap and the pay total.
    const pay = await payContact(beta, beta.device, (3n * DOLLAR) / 2n);
    expectOk(pay.outcome);
    const contact = view(beta).roles[2]?.contacts.find(
      (c) => c.destination === beta.contacts[0]?.usdc,
    );
    expect(contact?.window).toMatchObject({
      rule: 'rolling',
      spent: (3n * DOLLAR) / 2n,
      windowStart: SLOT,
    });
    expect(contact?.leftNow).toBe(DOLLAR / 2n);
    expect(contact?.risesAt).toBe(SLOT + TEST_WINDOW + 1n);
    // Read later in the same window, it still started with the payment.
    const later = view(beta, SLOT + 10n).roles[2]?.contacts.find(
      (c) => c.destination === beta.contacts[0]?.usdc,
    );
    expect(later).toEqual(contact);
    expect([trade.planned.size, pay.planned.size]).toMatchInlineSnapshot(`
      [
        470,
        450,
      ]
    `);

    // A refill: the totals are reset, and the window comes back full.
    preset = await refill(beta, preset);
    expect(tokenOf(view(beta), 1, USDC)).toMatchObject({ total: usdcTotal, leftNow: 3n * DOLLAR });
    expect(await matchesPreset(view(beta), preset)).toEqual({
      ok: true,
      roles: { trade: 1, pay: 2 },
    });

    // A new device: same role ids, and the contact's counter is kept.
    const next = await generateKeyPairSigner();
    const replace = expectPlanned(
      planReplaceDevice({
        config: plan.accounts.config,
        main: beta.main.address,
        newDevice: next.address,
        roleIds: [1, 2],
        floatLamports: SOL / 100n,
        computeBudget: COMPUTE,
      }),
    );
    expectOk(await sendPlanned(svm, replace, beta.main));
    expect(lamportsOf(svm, next.address)).toBe(SOL / 100n);
    expect((await matchesPreset(view(beta), preset)).ok).toBe(false);
    preset = { ...preset, device: next.address };
    expect(await matchesPreset(view(beta), preset)).toEqual({
      ok: true,
      roles: { trade: 1, pay: 2 },
    });
    const kept = view(beta).roles[2]?.contacts.find(
      (c) => c.destination === beta.contacts[0]?.usdc,
    );
    expect(kept?.leftNow).toBe(DOLLAR / 2n);
    expectRefused((await payContact(beta, beta.device, 1n)).outcome, {
      custom: SwigErrorCode.PermissionDenied,
    });

    // Stop AI from the device itself: the roles go, their rent goes to the main wallet.
    const mainBefore = lamportsOf(svm, beta.main.address);
    const stop = expectPlanned(
      planStopAi({
        config: plan.accounts.config,
        by: 'device',
        key: next.address,
        roleIds: [1, 2],
        rentClaimer: beta.main.address,
        computeBudget: COMPUTE,
      }),
    );
    expectOk(await sendPlanned(svm, stop, next));
    expect(lamportsOf(svm, beta.main.address)).toBeGreaterThan(mainBefore);
    expect(view(beta).roles.map((r) => r.id)).toEqual([0]);
    expect(await matchesPreset(view(beta), preset)).toEqual({
      ok: false,
      difference: { code: 'trade_role_missing' },
    });
    expectRefused((await payContact(beta, next, 1n)).outcome, {
      custom: SwigErrorCode.InvalidAuthorityNotFoundByRoleId,
    });

    // Move AI funds home: every token, the wrapped SOL unwrapped, and the SOL.
    const wallet = plan.accounts.wallet;
    const balances = [
      { mint: USDC, decimals: 6, amount: tokenBalance(svm, await ata(wallet, USDC)) },
      { mint: USDT, decimals: 6, amount: tokenBalance(svm, await ata(wallet, USDT)) },
    ];
    const home = expectPlanned(
      await planMoveHome({
        config: plan.accounts.config,
        main: beta.main.address,
        tokens: balances,
        unwrapSol: true,
        closeTokenAccounts: true,
        walletLamports: lamportsOf(svm, wallet),
        rentExemptMinimum: svm.minimumBalanceForRentExemption(0n),
        computeBudget: COMPUTE,
      }),
    );
    const usdcHome = tokenBalance(svm, await ata(beta.main.address, USDC));
    expectOk(await sendPlanned(svm, home, beta.main));
    expect(tokenBalance(svm, await ata(wallet, USDC))).toBe(0n);
    expect(tokenBalance(svm, await ata(wallet, USDT))).toBe(0n);
    expect(svm.getAccount(await ata(wallet, WRAPPED_SOL_MINT)).exists).toBe(false);
    expect(tokenBalance(svm, await ata(beta.main.address, USDC))).toBe(
      usdcHome + (balances[0]?.amount ?? 0n),
    );
    expect(lamportsOf(svm, wallet)).toBe(svm.minimumBalanceForRentExemption(0n));
    const after = view(beta);
    expect([after.root, after.rentClaimer, after.roles.length]).toEqual([
      beta.main.address,
      beta.main.address,
      1,
    ]);
    expect([replace.size, stop.size, home.size]).toMatchInlineSnapshot(`
      [
        441,
        366,
        712,
      ]
    `);
  });
});
