// Stop, Move home and a packed stop-and-home, planned and run on the real
// program, then checked as the main wallet. Rents come from the accounts
// the plan names; nothing here is copied from a lamport delta except what
// the check itself reads off the observation (a closed account's balance).

import { generateKeyPairSigner, lamports } from '@solana/kit';
import { getCloseAccountInstruction } from '@solana-program/token';
import { expect, it } from 'vitest';

import {
  checkRootHome,
  checkRootLedger,
  checkRootStop,
  getSetRentClaimerInstruction,
  planMoveHome,
  planStopAi,
  planStopAndHome,
  readAllowance,
  readSwigLayout,
  type HomeInput,
} from '../src';
import { addRole, defaultTradeActions, expectOk, makeAllowance, SOL } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { expectPlanned, sendPlanned } from './harness/plan';
import {
  allowanceAccounts,
  expectedHome,
  expectedPacked,
  expectedSetup,
  expectedStop,
  observeMain,
  planBeta,
  ROOT_FEE,
} from './harness/root';
import { accountData, send } from './harness/svm';
import { ata, lamportsOf, setTokenAccount, tokenBalance, USDC, USDT } from './harness/tokens';

function stopInput(beta: Beta, roleIds: number[], rentClaimer = beta.main.address) {
  return {
    config: beta.plan.accounts.config,
    by: 'main' as const,
    key: beta.main.address,
    roleIds,
    rentClaimer,
    computeBudget: COMPUTE,
  };
}

async function homeInput(beta: Beta, change: Partial<HomeInput> = {}): Promise<HomeInput> {
  const wallet = beta.plan.accounts.wallet;
  return {
    config: beta.plan.accounts.config,
    main: beta.main.address,
    tokens: [
      { mint: USDC, decimals: 6, amount: tokenBalance(beta.svm, await ata(wallet, USDC)) },
      { mint: USDT, decimals: 6, amount: tokenBalance(beta.svm, await ata(wallet, USDT)) },
    ],
    unwrapSol: true,
    closeTokenAccounts: true,
    walletLamports: lamportsOf(beta.svm, wallet),
    rentExemptMinimum: beta.svm.minimumBalanceForRentExemption(0n),
    computeBudget: COMPUTE,
    ...change,
  };
}

async function passHome(beta: Beta, change: Partial<HomeInput> = {}) {
  const input = await homeInput(beta, change);
  const planned = expectPlanned(await planMoveHome(input));
  const { config, wallet } = beta.plan.accounts;
  const run = await observeMain(beta.svm, planned, beta.main, await allowanceAccounts(wallet));
  const expected = expectedHome(
    beta.svm,
    beta.main.address,
    config,
    wallet,
    planned.effects,
    run.before,
  );
  const ledger = await checkRootLedger(run.observed, expected);
  expect(ledger).toEqual({ ok: true, value: { fee: ROOT_FEE } });
  expect(run.observed.fee.base + run.observed.fee.priority).toBe(ROOT_FEE);
  return { planned, run, expected, config, wallet };
}

it('a Stop of both roles, and of one role, pays one fee and releases rent to the claimer', async () => {
  const both = await setUpBeta();
  const beforeBoth = accountData(both.svm, both.plan.accounts.config);
  const stopBoth = expectPlanned(planStopAi(stopInput(both, [1, 2])));
  const ranBoth = await observeMain(both.svm, stopBoth, both.main, [both.plan.accounts.wallet]);
  const expectedBoth = expectedStop(
    both.main.address,
    both.plan.accounts.config,
    both.plan.accounts.wallet,
    both.main.address,
  );
  expect(await checkRootLedger(ranBoth.observed, expectedBoth)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  const afterBoth = accountData(both.svm, both.plan.accounts.config);
  expect(checkRootStop(beforeBoth, afterBoth, [1, 2])).toEqual({ ok: true, value: { kept: [0] } });

  const one = await setUpBeta();
  const before = accountData(one.svm, one.plan.accounts.config);
  const stopOne = expectPlanned(planStopAi(stopInput(one, [1])));
  const ran = await observeMain(one.svm, stopOne, one.main, [one.plan.accounts.wallet]);
  const expected = expectedStop(
    one.main.address,
    one.plan.accounts.config,
    one.plan.accounts.wallet,
    one.main.address,
  );
  expect(await checkRootLedger(ran.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  const after = accountData(one.svm, one.plan.accounts.config);
  expect(checkRootStop(before, after, [1])).toEqual({ ok: true, value: { kept: [0, 2] } });
  const beforeView = readAllowance(before, 0n);
  const afterView = readAllowance(after, 0n);
  expect(afterView.roles.find((role) => role.id === 2)).toEqual(
    beforeView.roles.find((role) => role.id === 2),
  );
  expect(afterView.nextRoleId).toBe(beforeView.nextRoleId);
});

it('sends released rent to a claimer that is not the main wallet', async () => {
  const made = await makeAllowance();
  expectOk(await addRole(made, made.device.address, defaultTradeActions()));
  const claimer = await generateKeyPairSigner();
  made.svm.airdrop(claimer.address, lamports(SOL / 100n));
  expectOk(
    await send(made.svm, made.main, [
      getSetRentClaimerInstruction({
        swig: made.swig.config,
        payer: made.main,
        actingRoleId: 0,
        actingAuthority: made.main,
        rentClaimer: claimer.address,
      }),
    ]),
  );
  const before = {
    config: lamportsOf(made.svm, made.swig.config),
    claimer: lamportsOf(made.svm, claimer.address),
    main: lamportsOf(made.svm, made.main.address),
  };
  const stop = expectPlanned(
    planStopAi({
      config: made.swig.config,
      by: 'main',
      key: made.main.address,
      roleIds: [1],
      rentClaimer: claimer.address,
      computeBudget: COMPUTE,
    }),
  );
  const run = await observeMain(made.svm, stop, made.main, [claimer.address, made.swig.wallet]);
  const released = before.config - lamportsOf(made.svm, made.swig.config);
  expect(lamportsOf(made.svm, claimer.address) - before.claimer).toBe(released);
  expect(lamportsOf(made.svm, made.main.address) - before.main).toBe(-ROOT_FEE);
  const expected = expectedStop(
    made.main.address,
    made.swig.config,
    made.swig.wallet,
    claimer.address,
  );
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
});

it('brings funds home with and without closing, unwrapping, extra SOL, or a new account', async () => {
  const closed = await setUpBeta();
  const before = accountData(closed.svm, closed.plan.accounts.config);
  await passHome(closed);
  expect(checkRootHome(before, accountData(closed.svm, closed.plan.accounts.config))).toEqual({
    ok: true,
    value: { kept: readSwigLayout(before).roles.map((role) => role.id) },
  });

  const kept = await setUpBeta();
  await passHome(kept, { unwrapSol: false, closeTokenAccounts: false });

  const closeOnly = await setUpBeta();
  await passHome(closeOnly, { unwrapSol: false, closeTokenAccounts: true });

  const unwrapOnly = await setUpBeta();
  await passHome(unwrapOnly, { unwrapSol: true, closeTokenAccounts: false });

  const endowed = await setUpBeta();
  endowed.svm.airdrop(endowed.plan.accounts.wallet, lamports(SOL / 100n));
  const endowedHome = await passHome(endowed);
  expect(endowedHome.expected.solHome).toBe(SOL / 100n);

  const opened = await setUpBeta();
  const usdc = await ata(opened.main.address, USDC);
  setTokenAccount(opened.svm, usdc, USDC, opened.main.address, 0n);
  expectOk(
    await send(opened.svm, opened.main, [
      getCloseAccountInstruction({
        account: usdc,
        destination: opened.main.address,
        owner: opened.main,
      }),
    ]),
  );
  expect(opened.svm.getAccount(usdc).exists).toBe(false);
  const created = await passHome(opened);
  const open = created.expected.opens.find((item) => item.account === usdc);
  expect(open).toBeDefined();
  expect(created.run.before.get(usdc)).toBeNull();
});

it('a packed stop and home passes the stop check and the ledger, and fails the home check', async () => {
  const beta = await setUpBeta();
  const before = accountData(beta.svm, beta.plan.accounts.config);
  const plan = expectPlanned(
    await planStopAndHome({ stop: stopInput(beta, [1, 2]), home: await homeInput(beta) }),
  );
  expect(plan).toHaveLength(1);
  const tx = plan[0];
  if (tx === undefined) throw new Error('no packed transaction');
  const run = await observeMain(
    beta.svm,
    tx,
    beta.main,
    await allowanceAccounts(beta.plan.accounts.wallet),
  );
  const expected = expectedPacked(
    beta.svm,
    beta.main.address,
    beta.plan.accounts.config,
    beta.plan.accounts.wallet,
    beta.main.address,
    tx.effects,
    run.before,
  );
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  const after = accountData(beta.svm, beta.plan.accounts.config);
  expect(checkRootStop(before, after, [1, 2])).toEqual({ ok: true, value: { kept: [0] } });
  expect(checkRootHome(before, after)).toEqual({ ok: false, reason: 'role_removed' });
});

it('packs a stop whose rent claimer is not the main wallet with the move home', async () => {
  const made = await makeAllowance();
  expectOk(await addRole(made, made.device.address, defaultTradeActions()));
  const claimer = await generateKeyPairSigner();
  made.svm.airdrop(claimer.address, lamports(SOL / 100n));
  expectOk(
    await send(made.svm, made.main, [
      getSetRentClaimerInstruction({
        swig: made.swig.config,
        payer: made.main,
        actingRoleId: 0,
        actingAuthority: made.main,
        rentClaimer: claimer.address,
      }),
    ]),
  );
  const home: HomeInput = {
    config: made.swig.config,
    main: made.main.address,
    tokens: [
      { mint: USDC, decimals: 6, amount: 0n },
      { mint: USDT, decimals: 6, amount: 0n },
    ],
    unwrapSol: false,
    closeTokenAccounts: false,
    walletLamports: lamportsOf(made.svm, made.swig.wallet),
    rentExemptMinimum: made.svm.minimumBalanceForRentExemption(0n),
    computeBudget: COMPUTE,
  };
  const plan = expectPlanned(
    await planStopAndHome({
      stop: {
        config: made.swig.config,
        by: 'main',
        key: made.main.address,
        roleIds: [1],
        rentClaimer: claimer.address,
        computeBudget: COMPUTE,
      },
      home,
    }),
  );
  expect(plan).toHaveLength(1);
  const tx = plan[0];
  if (tx === undefined) throw new Error('no packed transaction');
  const run = await observeMain(made.svm, tx, made.main, [
    claimer.address,
    ...(await allowanceAccounts(made.swig.wallet)),
  ]);
  const expected = expectedPacked(
    made.svm,
    made.main.address,
    made.swig.config,
    made.swig.wallet,
    claimer.address,
    tx.effects,
    run.before,
  );
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
});

it('a later setup transaction passes with the device and the wallet left out of the observation', async () => {
  const beta = await planBeta();
  const first = beta.plan.transactions[0];
  const second = beta.plan.transactions[1];
  if (first === undefined || second === undefined) throw new Error('setup did not pack');
  expectOk(await sendPlanned(beta.svm, first, beta.main));
  const { config, wallet } = beta.plan.accounts;
  const run = await observeMain(beta.svm, second, beta.main, []);
  const expected = expectedSetup(beta.svm, second, run.before, beta.input, config, wallet, false);
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  // Edited observation: drop two accounts the role transaction does not fund.
  const hidden = {
    ...run.observed,
    accounts: run.observed.accounts.filter(
      (account) => account.address !== wallet && account.address !== beta.input.device,
    ),
  };
  expect(await checkRootLedger(hidden, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
});
