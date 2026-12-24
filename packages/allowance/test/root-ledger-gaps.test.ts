// Edited observations and expected lists that reach one check each. The real
// program does not omit an account the transaction wrote, or name an address
// this package would not derive. The passing transactions are in root-ledger.test.ts.

import { generateKeyPairSigner, lamports, type Address } from '@solana/kit';
import type { ObservedChange } from '@voxsol/solana/observe';
import { getCloseAccountInstruction } from '@solana-program/token';
import { beforeAll, expect, it } from 'vitest';

import {
  checkRootLedger,
  getSetRentClaimerInstruction,
  planMoveHome,
  planStopAi,
  type ExpectedHome,
  type ExpectedRootLedger,
  type ExpectedSetup,
  type HomeInput,
  type RootRefusal,
} from '../src';
import { addRole, defaultTradeActions, expectOk, makeAllowance, SOL } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { expectPlanned } from './harness/plan';
import {
  allowanceAccounts,
  expectedHome,
  expectedSetup,
  expectedStop,
  observeMain,
  planBeta,
  ROOT_FEE,
} from './harness/root';
import { lamportsAfter, mapAccount, mapToken } from './harness/root-edit';
import { send } from './harness/svm';
import { ata, lamportsOf, setTokenAccount, tokenBalance, USDC, USDT } from './harness/tokens';

interface Held {
  readonly observed: ObservedChange;
  readonly expected: ExpectedRootLedger;
  readonly config: Address;
  readonly wallet: Address;
  readonly main: Address;
  readonly claimer: Address;
}

let setup: Held;
let third: Held;
let closed: Held;
let kept: Held;
let opened: Held;

function asSetup(held: Held): ExpectedSetup {
  if (held.expected.kind !== 'setup') throw new Error('not a setup');
  return held.expected;
}

function asHome(held: Held): ExpectedHome {
  if (held.expected.kind !== 'home') throw new Error('not a home');
  return held.expected;
}

function without(observed: ObservedChange, at: Address): ObservedChange {
  return { ...observed, accounts: observed.accounts.filter((account) => account.address !== at) };
}

async function refuse(observed: ObservedChange, expected: ExpectedRootLedger, reason: RootRefusal) {
  expect(await checkRootLedger(observed, expected), reason).toEqual({ ok: false, reason });
}

function homeInput(beta: Beta, change: Partial<HomeInput> = {}): Promise<HomeInput> {
  const wallet = beta.plan.accounts.wallet;
  return ata(wallet, USDC).then(async (usdc) => ({
    config: beta.plan.accounts.config,
    main: beta.main.address,
    tokens: [
      { mint: USDC, decimals: 6, amount: tokenBalance(beta.svm, usdc) },
      { mint: USDT, decimals: 6, amount: tokenBalance(beta.svm, await ata(wallet, USDT)) },
    ],
    unwrapSol: true,
    closeTokenAccounts: true,
    walletLamports: lamportsOf(beta.svm, wallet),
    rentExemptMinimum: beta.svm.minimumBalanceForRentExemption(0n),
    computeBudget: COMPUTE,
    ...change,
  }));
}

async function holdHome(
  change: Partial<HomeInput> = {},
  prepare?: (beta: Beta) => void | Promise<void>,
): Promise<Held> {
  const beta = await setUpBeta();
  if (prepare !== undefined) await prepare(beta);
  const planned = expectPlanned(await planMoveHome(await homeInput(beta, change)));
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
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  return {
    observed: run.observed,
    expected,
    config,
    wallet,
    main: beta.main.address,
    claimer: beta.main.address,
  };
}

beforeAll(async () => {
  const beta = await planBeta();
  const first = beta.plan.transactions[0];
  if (first === undefined) throw new Error('no setup transaction');
  const { config, wallet } = beta.plan.accounts;
  const run = await observeMain(beta.svm, first, beta.main, [
    beta.input.device,
    ...(await allowanceAccounts(wallet)),
  ]);
  const expected = expectedSetup(beta.svm, first, run.before, beta.input, config, wallet, true);
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  setup = {
    observed: run.observed,
    expected,
    config,
    wallet,
    main: beta.input.main,
    claimer: beta.input.main,
  };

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
  const thirdStop = expectPlanned(
    planStopAi({
      config: made.swig.config,
      by: 'main',
      key: made.main.address,
      roleIds: [1],
      rentClaimer: claimer.address,
      computeBudget: COMPUTE,
    }),
  );
  const thirdRun = await observeMain(made.svm, thirdStop, made.main, [
    claimer.address,
    made.swig.wallet,
  ]);
  const thirdExpected = expectedStop(
    made.main.address,
    made.swig.config,
    made.swig.wallet,
    claimer.address,
  );
  expect(await checkRootLedger(thirdRun.observed, thirdExpected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  third = {
    observed: thirdRun.observed,
    expected: thirdExpected,
    config: made.swig.config,
    wallet: made.swig.wallet,
    main: made.main.address,
    claimer: claimer.address,
  };

  closed = await holdHome();
  kept = await holdHome({ unwrapSol: false, closeTokenAccounts: false });
  opened = await holdHome({}, async (fresh) => {
    const usdc = await ata(fresh.main.address, USDC);
    setTokenAccount(fresh.svm, usdc, USDC, fresh.main.address, 0n);
    expectOk(
      await send(fresh.svm, fresh.main, [
        getCloseAccountInstruction({
          account: usdc,
          destination: fresh.main.address,
          owner: fresh.main,
        }),
      ]),
    );
  });
});

it('refuses a setup that hides the main wallet or a token destination', async () => {
  // Edited observation. The destination is also taken out of the gain and
  // created lists, which would otherwise refuse the same missing account first.
  const funded = asSetup(setup);
  await refuse(without(setup.observed, setup.main), funded, 'account_not_observed');
  const created = funded.createdTokenAccounts.find((item) =>
    funded.tokens.some((credit) => credit.to === item.account),
  );
  if (created === undefined) throw new Error('no credited create');
  await refuse(
    without(setup.observed, created.account),
    {
      ...funded,
      lamportGains: funded.lamportGains.filter((item) => item.address !== created.account),
      createdTokenAccounts: funded.createdTokenAccounts.filter(
        (item) => item.account !== created.account,
      ),
    },
    'account_not_observed',
  );
});

it('refuses a home whose addresses are not the derived ones', async () => {
  // Edited expected. The observation is the one the program produced.
  const moving = asHome(kept);
  const move = moving.tokens[0];
  if (move === undefined) throw new Error('no move');
  await refuse(
    kept.observed,
    { ...moving, tokens: [{ ...move, from: moving.main }, ...moving.tokens.slice(1)] },
    'inconsistent_addresses',
  );
  const closing = asHome(closed);
  const close = closing.closes[0];
  if (close === undefined) throw new Error('no close');
  await refuse(
    closed.observed,
    { ...closing, closes: [{ ...close, account: closing.main }, ...closing.closes.slice(1)] },
    'inconsistent_addresses',
  );
  const creating = asHome(opened);
  const open = creating.opens[0];
  if (open === undefined) throw new Error('no open');
  await refuse(
    opened.observed,
    { ...creating, opens: [{ ...open, account: creating.wallet }, ...creating.opens.slice(1)] },
    'inconsistent_addresses',
  );
});

it('refuses a stop or home whose required account was not observed', async () => {
  // Edited observations: an account removed, or a before side cleared.
  await refuse(without(third.observed, third.claimer), third.expected, 'account_not_observed');
  const closing = asHome(closed);
  const close = closing.closes[0];
  if (close === undefined) throw new Error('no close');
  await refuse(without(closed.observed, close.account), closed.expected, 'account_not_observed');
  const creating = asHome(opened);
  const open = creating.opens[0];
  if (open === undefined) throw new Error('no open');
  await refuse(without(opened.observed, open.account), opened.expected, 'account_not_observed');
  const move = asHome(kept).tokens[0];
  if (move === undefined) throw new Error('no move');
  await refuse(without(kept.observed, move.from), kept.expected, 'account_not_observed');
  await refuse(without(closed.observed, closed.wallet), closed.expected, 'account_not_observed');
  await refuse(
    mapAccount(closed.observed, closed.wallet, (account) => ({ ...account, before: null })),
    closed.expected,
    'account_not_observed',
  );
  await refuse(without(closed.observed, closed.config), closed.expected, 'account_not_observed');
  await refuse(
    mapAccount(closed.observed, closed.config, (account) => ({ ...account, before: null })),
    closed.expected,
    'account_not_observed',
  );
});

it('checks every account a setup opens, not only the first', async () => {
  // Edited observations: one new account at a time can be spent from by the AI's key.
  const funded = asSetup(setup);
  expect(funded.createdTokenAccounts.length).toBeGreaterThan(1);
  for (const { account } of funded.createdTokenAccounts) {
    const handed = mapToken(setup.observed, account, 'after', (token) => ({
      ...token,
      delegate: funded.device,
    }));
    await refuse(handed, funded, 'authority_changed');
  }
});

it('refuses an opened account for another token when nothing was moved into it', async () => {
  // Edited observation and expected: the USDT account is opened and left empty,
  // so only the check on opened accounts looks at its token.
  const funded = asSetup(setup);
  const credit = funded.tokens.find((item) => item.mint === USDT);
  if (credit === undefined || credit.from === null) throw new Error('no USDT credit');
  const from = credit.from;
  const unmoved = (observed: ObservedChange) => ({
    ...observed,
    accounts: observed.accounts.map((account) =>
      account.address === from ? { ...account, after: account.before } : account,
    ),
  });
  const empty = mapToken(unmoved(setup.observed), credit.to, 'after', (token) => ({
    ...token,
    amount: 0n,
  }));
  const opening = { ...funded, tokens: funded.tokens.filter((item) => item !== credit) };
  expect(await checkRootLedger(empty, opening)).toEqual({ ok: true, value: { fee: ROOT_FEE } });
  const swapped = mapToken(empty, credit.to, 'after', (token) => ({ ...token, mint: USDC }));
  await refuse(swapped, opening, 'wrong_mint');
});

it('refuses tokens from an account another token program runs', async () => {
  // Edited observation: the same bytes under a program this version does not send with.
  const funded = asSetup(setup);
  for (const { from } of funded.tokens) {
    if (from === null) continue;
    const elsewhere = mapAccount(setup.observed, from, (account) => ({
      ...account,
      before: account.before && { ...account.before, programOwner: funded.config },
      after: account.after && { ...account.after, programOwner: funded.config },
    }));
    await refuse(elsewhere, funded, 'wrong_owner');
  }
});

it('refuses SOL turning up on, or leaving, a token account that only moves its tokens', async () => {
  // Edited observations of a home that closes and opens nothing.
  const moving = asHome(kept);
  expect(moving.tokens.length).toBeGreaterThan(1);
  for (const account of moving.tokens.flatMap((move) => [move.from, move.to])) {
    for (const by of [1n, -1n]) {
      await refuse(lamportsAfter(kept.observed, account, by), moving, 'unexpected_lamports');
    }
  }
});
