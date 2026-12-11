// Inputs the reviews found would pass, each one field away from a real
// observation or a real expected object. The program will not produce the
// edited side; the test says which side is edited.

import { getCloseAccountInstruction } from '@solana-program/token';
import { generateKeyPairSigner, type Address } from '@solana/kit';
import type { ObservedChange } from '@voxsol/solana/observe';
import { beforeAll, expect, it } from 'vitest';

import {
  checkRootLedger,
  planMoveHome,
  planStopAi,
  type ExpectedHome,
  type ExpectedRootLedger,
  type ExpectedSetup,
  type ExpectedStop,
  type ExpectedStopAndHome,
  type HomeInput,
  type RootRefusal,
} from '../src';
import { setUpBeta, COMPUTE, type Beta } from './harness/beta';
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
import {
  appendAccount,
  followWallet,
  lamportsAfter,
  mapAccount,
  mapBefore,
  mapToken,
  requireAccount,
  systemState,
  tokenOf,
} from './harness/root-edit';
import { accountData, send } from './harness/svm';
import { ata, lamportsOf, setTokenAccount, tokenBalance, USDC, USDT, WSOL } from './harness/tokens';

interface Held<T> {
  readonly observed: ObservedChange;
  readonly expected: T;
  readonly config: Address;
  readonly wallet: Address;
  readonly main: Address;
}

let setup: Held<ExpectedSetup>;
let stopped: Held<ExpectedStop>;
let stopId: Uint8Array;
let closed: Held<ExpectedHome>;
let kept: Held<ExpectedHome>;
let opened: Held<ExpectedHome>;
let stranger: Address;

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(what);
  return value;
}

async function refuse(
  observed: ObservedChange,
  expected: ExpectedRootLedger,
  reason: RootRefusal,
): Promise<void> {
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
  prepare?: (beta: Beta) => Promise<void>,
): Promise<Held<ExpectedHome>> {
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
  return { observed: run.observed, expected, config, wallet, main: beta.main.address };
}

function retarget(observed: ObservedChange, at: Address, owner: Address): ObservedChange {
  let next = observed;
  const account = requireAccount(observed, at);
  if (account.before?.token !== null && account.before?.token !== undefined) {
    next = mapToken(next, at, 'before', (token) => ({ ...token, owner }));
  }
  if (account.after?.token !== null && account.after?.token !== undefined) {
    next = mapToken(next, at, 'after', (token) => ({ ...token, owner }));
  }
  return next;
}

beforeAll(async () => {
  stranger = (await generateKeyPairSigner()).address;
  const beta = await planBeta();
  const first = must(beta.plan.transactions[0], 'no setup transaction');
  const { config, wallet } = beta.plan.accounts;
  const extra = [beta.input.device, ...(await allowanceAccounts(wallet))];
  const run = await observeMain(beta.svm, first, beta.main, extra);
  const expected = expectedSetup(beta.svm, first, run.before, beta.input, config, wallet, true);
  expect(await checkRootLedger(run.observed, expected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  setup = { observed: run.observed, expected, config, wallet, main: beta.input.main };

  const betaStop = await setUpBeta();
  const stopping = expectPlanned(
    planStopAi({
      config: betaStop.plan.accounts.config,
      by: 'main',
      key: betaStop.main.address,
      roleIds: [1, 2],
      rentClaimer: betaStop.main.address,
      computeBudget: COMPUTE,
    }),
  );
  const stoppedRun = await observeMain(betaStop.svm, stopping, betaStop.main, [
    betaStop.plan.accounts.wallet,
  ]);
  const stopExpected = expectedStop(
    betaStop.main.address,
    betaStop.plan.accounts.config,
    betaStop.plan.accounts.wallet,
    betaStop.main.address,
  );
  expect(await checkRootLedger(stoppedRun.observed, stopExpected)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  stopId = accountData(betaStop.svm, betaStop.plan.accounts.config).slice(2, 34);
  stopped = {
    observed: stoppedRun.observed,
    expected: stopExpected,
    config: betaStop.plan.accounts.config,
    wallet: betaStop.plan.accounts.wallet,
    main: betaStop.main.address,
  };

  closed = await holdHome();
  kept = await holdHome({ unwrapSol: false, closeTokenAccounts: false });
  opened = await holdHome({ unwrapSol: false, closeTokenAccounts: false }, async (fresh) => {
    const usdc = await ata(fresh.main.address, USDC);
    setTokenAccount(fresh.svm, usdc, USDC, fresh.main.address, 0n);
    const closedAta = await send(fresh.svm, fresh.main, [
      getCloseAccountInstruction({
        account: usdc,
        destination: fresh.main.address,
        owner: fresh.main,
      }),
    ]);
    expect(closedAta.ok).toBe(true);
  });
});

it('refuses a setup gain that is not one of the allowance addresses', async () => {
  const funded = setup.expected;
  const gain = 5n;
  const paid = followWallet(
    lamportsAfter(
      appendAccount(setup.observed, stranger, systemState(1n), systemState(1n + gain)),
      setup.main,
      -gain,
    ),
    setup.main,
  );
  await refuse(
    paid,
    { ...funded, lamportGains: [...funded.lamportGains, { address: stranger, lamports: gain }] },
    'inconsistent_addresses',
  );
});

it('refuses a non-wrapped credit with no source account', async () => {
  const funded = setup.expected;
  const credit = must(
    funded.tokens.find((item) => item.from !== null && item.mint !== WSOL),
    'no sourced credit',
  );
  const from = credit.from;
  if (from === null) throw new Error('no source');
  const beforeAmount = requireAccount(setup.observed, from).before?.token?.amount;
  if (beforeAmount === undefined) throw new Error('no source balance');
  const edited = mapToken(setup.observed, from, 'after', (token) => ({
    ...token,
    amount: beforeAmount,
  }));
  const tokens = funded.tokens.map((item) =>
    item.mint === credit.mint && item.to === credit.to ? { ...item, from: null } : item,
  );
  await refuse(edited, { ...funded, tokens }, 'inconsistent_addresses');
});

it('refuses a created token account left off the list, and a duplicate', async () => {
  const funded = setup.expected;
  const created = must(
    funded.createdTokenAccounts.find((item) =>
      funded.tokens.some((credit) => credit.to === item.account),
    ),
    'no created credit',
  );
  await refuse(
    setup.observed,
    {
      ...funded,
      createdTokenAccounts: funded.createdTokenAccounts.filter(
        (item) => item.account !== created.account,
      ),
    },
    'wrong_owner',
  );
  await refuse(
    setup.observed,
    { ...funded, createdTokenAccounts: [...funded.createdTokenAccounts, created] },
    'invalid_expected',
  );
});

it('refuses lamports arriving at a credit that is not a listed gain', async () => {
  const funded = setup.expected;
  const credit = must(
    funded.tokens.find((item) => item.from !== null && item.mint !== WSOL),
    'no sourced credit',
  );
  const gain = must(
    funded.lamportGains.find((item) => item.address === credit.to),
    'credit is not a gain',
  );
  const account = requireAccount(setup.observed, credit.to);
  const after = account.after;
  const token = after?.token;
  if (after === null || token === null || token === undefined) throw new Error('no credit account');
  const withBefore = mapAccount(setup.observed, credit.to, (item) => ({
    ...item,
    before: {
      ...after,
      lamports: after.lamports - gain.lamports,
      token: { ...token, amount: token.amount - credit.amount },
    },
  }));
  const balanced = followWallet(lamportsAfter(withBefore, setup.main, gain.lamports), setup.main);
  await refuse(
    balanced,
    {
      ...funded,
      lamportGains: funded.lamportGains.filter((item) => item.address !== credit.to),
      createdTokenAccounts: funded.createdTokenAccounts.filter(
        (item) => item.account !== credit.to,
      ),
    },
    'unexpected_lamports',
  );
});

it('refuses a stop that releases nothing, and a move labelled as a stop that does not', async () => {
  const config = requireAccount(stopped.observed, stopped.config);
  if (config.before === null || config.after === null) throw new Error('stop config');
  const released = config.before.lamports - config.after.lamports;
  expect(released > 0n).toBe(true);
  const afterLamports = config.after.lamports;
  const zeroed = mapBefore(stopped.observed, stopped.config, (before) => ({
    ...before,
    lamports: afterLamports,
  }));
  const balanced = followWallet(lamportsAfter(zeroed, stopped.main, -released), stopped.main);
  await refuse(balanced, stopped.expected, 'unexpected_lamports');

  const labeled: ExpectedStopAndHome = {
    ...closed.expected,
    kind: 'stop_and_home',
    rentClaimer: closed.main,
  };
  await refuse(closed.observed, labeled, 'unexpected_lamports');
});

it('refuses a rent claimer that is an account this transaction uses', async () => {
  await refuse(
    stopped.observed,
    { ...stopped.expected, rentClaimer: stopped.config },
    'invalid_expected',
  );
  await refuse(
    stopped.observed,
    { ...stopped.expected, rentClaimer: stopped.wallet },
    'invalid_expected',
  );
  const home = opened.expected;
  const open = must(home.opens[0], 'no open');
  const closing = must(
    closed.expected.closes.find((item) => item.mint !== WSOL),
    'no close',
  );
  const move = must(closed.expected.tokens[0], 'no move');
  const claimOpen: ExpectedStopAndHome = {
    ...home,
    kind: 'stop_and_home',
    rentClaimer: open.account,
  };
  const claimClose: ExpectedStopAndHome = {
    ...closed.expected,
    kind: 'stop_and_home',
    rentClaimer: closing.account,
  };
  const claimMove: ExpectedStopAndHome = {
    ...closed.expected,
    kind: 'stop_and_home',
    rentClaimer: move.to,
  };
  await refuse(opened.observed, claimOpen, 'invalid_expected');
  await refuse(closed.observed, claimClose, 'invalid_expected');
  await refuse(closed.observed, claimMove, 'invalid_expected');
});

it('refuses a closed balance that was not moved home, and a wrapped-SOL close that is not native', async () => {
  const home = closed.expected;
  const close = must(
    home.closes.find((item) => item.mint !== WSOL),
    'no token close',
  );
  const move = must(
    home.tokens.find((item) => item.from === close.account),
    'close was not moved',
  );
  const dest = requireAccount(closed.observed, move.to);
  const beforeAmount = dest.before?.token?.amount;
  if (beforeAmount === undefined) throw new Error('no destination balance');
  const source = requireAccount(closed.observed, close.account);
  const held = source.before?.token?.amount;
  if (held === undefined || held === 0n) throw new Error('close held nothing');
  const burned = mapToken(closed.observed, move.to, 'after', (token) => ({
    ...token,
    amount: beforeAmount,
  }));
  await refuse(
    burned,
    { ...home, tokens: home.tokens.filter((item) => item.from !== close.account) },
    'unexpected_tokens',
  );

  const wsol = must(
    home.closes.find((item) => item.mint === WSOL),
    'no wrapped sol',
  );
  await refuse(
    mapToken(closed.observed, wsol.account, 'before', (token) => ({ ...token, isNative: false })),
    home,
    'wrong_amount',
  );
  const side = requireAccount(closed.observed, wsol.account);
  const token = side.before?.token;
  const lamportBalance = side.before?.lamports;
  if (token === undefined || token === null || lamportBalance === undefined) {
    throw new Error('no wrapped balance');
  }
  expect(token.isNative).toBe(true);
  expect(lamportBalance > token.amount).toBe(true);
  const gap = lamportBalance - token.amount;
  const shaved = followWallet(
    lamportsAfter(
      mapBefore(closed.observed, wsol.account, (before) => ({ ...before, lamports: token.amount })),
      closed.main,
      -gap,
    ),
    closed.main,
  );
  await refuse(shaved, home, 'wrong_amount');
});

it('refuses a move whose token accounts are not the wallets they should be', async () => {
  const home = kept.expected;
  const move = must(home.tokens[0], 'no kept move');
  await refuse(retarget(kept.observed, move.to, kept.wallet), home, 'wrong_owner');
  await refuse(retarget(kept.observed, move.from, kept.main), home, 'wrong_owner');
  await refuse(
    kept.observed,
    { ...home, tokens: [{ ...move, to: stranger }, ...home.tokens.slice(1)] },
    'inconsistent_addresses',
  );
  await refuse(
    mapToken(kept.observed, move.from, 'after', (token) => ({
      ...token,
      amount: token.amount + 1n,
    })),
    home,
    'wrong_amount',
  );
});

it('refuses an open whose rent is not the rent the caller stated', async () => {
  const home = opened.expected;
  const open = must(
    home.opens.find((item) => item.rentLamports > 0n),
    'no new open',
  );
  const raised = home.opens.map((item) =>
    item.account === open.account ? { ...item, rentLamports: item.rentLamports + 1n } : item,
  );
  await refuse(opened.observed, { ...home, opens: raised }, 'wrong_amount');

  const account = requireAccount(opened.observed, open.account);
  const after = account.after;
  const token = after?.token;
  const arriving = home.tokens.find((item) => item.to === open.account);
  if (after === null || token === null || token === undefined || arriving === undefined) {
    throw new Error('open has no arrival');
  }
  const existed = mapAccount(opened.observed, open.account, (item) => ({
    ...item,
    before: { ...after, token: { ...token, amount: token.amount - arriving.amount } },
  }));
  const claimed = home.opens.map((item) =>
    item.account === open.account ? { ...item, rentLamports: 1n } : item,
  );
  await refuse(existed, { ...home, opens: claimed }, 'wrong_amount');
});

it('refuses a negative priority fee once the payer balance matches it', async () => {
  const priority = setup.observed.fee.priority;
  expect(priority > 0n).toBe(true);
  const raised = followWallet(lamportsAfter(setup.observed, setup.main, priority + 1n), setup.main);
  await refuse(
    { ...raised, fee: { ...raised.fee, priority: -1n } },
    setup.expected,
    'fee_too_high',
  );
});

it('refuses a repeated observed account and a wallet pair that is not the main account', async () => {
  const mainAccount = requireAccount(setup.observed, setup.main);
  await refuse(
    { ...setup.observed, accounts: [...setup.observed.accounts, mainAccount] },
    setup.expected,
    'invalid_expected',
  );
  await refuse(
    {
      ...setup.observed,
      wallet: {
        lamportsBefore: setup.observed.wallet.lamportsBefore,
        lamportsAfter: setup.observed.wallet.lamportsAfter + 1n,
      },
    },
    setup.expected,
    'fee_payer',
  );
  await refuse(
    mapAccount(setup.observed, setup.main, (account) => ({ ...account, before: null })),
    setup.expected,
    'fee_payer',
  );
  await refuse(
    mapAccount(setup.observed, setup.main, (account) => ({ ...account, after: null })),
    setup.expected,
    'fee_payer',
  );
});

it('refuses an executable bit, a system account with data, and a missing after side', async () => {
  const wallet = requireAccount(stopped.observed, stopped.wallet);
  if (wallet.after === null) throw new Error('wallet missing');
  await refuse(
    mapAccount(stopped.observed, stopped.wallet, (account) => ({
      ...account,
      after: account.after === null ? null : { ...account.after, executable: true },
    })),
    stopped.expected,
    'authority_changed',
  );
  await refuse(
    mapAccount(setup.observed, setup.wallet, (account) => ({
      ...account,
      after: account.after === null ? null : { ...account.after, dataLength: 1 },
    })),
    setup.expected,
    'wrong_owner',
  );
  await refuse(
    mapAccount(stopped.observed, stopped.config, (account) => ({ ...account, after: null })),
    stopped.expected,
    'account_not_observed',
  );
  await refuse(
    mapAccount(closed.observed, closed.wallet, (account) => ({ ...account, after: null })),
    closed.expected,
    'account_not_observed',
  );
});

it('refuses extension bytes of the same length, and a token account appearing on the main wallet', async () => {
  const home = kept.expected;
  const source = must(home.tokens[0], 'no kept move').from;
  const extensions = mapToken(kept.observed, source, 'before', (token) => ({
    ...token,
    extensions: Uint8Array.of(1),
  }));
  await refuse(
    mapToken(extensions, source, 'after', (token) => ({ ...token, extensions: Uint8Array.of(2) })),
    home,
    'authority_changed',
  );
  await refuse(
    mapAccount(stopped.observed, stopped.main, (account) => {
      if (account.before === null || account.after === null) throw new Error('main missing');
      return { ...account, after: { ...account.after, dataLength: account.after.dataLength + 1 } };
    }),
    stopped.expected,
    'authority_changed',
  );
  await refuse(
    mapAccount(stopped.observed, stopped.main, (account) => {
      if (account.after === null) throw new Error('main missing');
      return { ...account, after: { ...account.after, token: tokenOf(USDC, stopped.main, 0n) } };
    }),
    stopped.expected,
    'authority_changed',
  );
});

it('refuses a wallet pair, an id, or a created account that is only wrong on one side', async () => {
  await refuse(
    {
      ...setup.observed,
      wallet: {
        lamportsBefore: setup.observed.wallet.lamportsBefore + 1n,
        lamportsAfter: setup.observed.wallet.lamportsAfter,
      },
    },
    setup.expected,
    'fee_payer',
  );
  await refuse(setup.observed, { ...setup.expected, id: new Uint8Array(31) }, 'invalid_expected');
  const fakeId = { length: 32 } as Uint8Array;
  await refuse(setup.observed, { ...setup.expected, id: fakeId }, 'invalid_expected');
  const identified = { ...stopped.expected, id: stopId };
  expect(await checkRootLedger(stopped.observed, identified)).toEqual({
    ok: true,
    value: { fee: ROOT_FEE },
  });
  await refuse(stopped.observed, { ...identified, config: stranger }, 'inconsistent_addresses');
  await refuse(stopped.observed, { ...identified, wallet: stranger }, 'inconsistent_addresses');
  const created = must(setup.expected.createdTokenAccounts[0], 'no created account');
  await refuse(
    setup.observed,
    {
      ...setup.expected,
      createdTokenAccounts: setup.expected.createdTokenAccounts.map((item) =>
        item.account === created.account ? { ...item, account: stranger } : item,
      ),
    },
    'inconsistent_addresses',
  );
});

it('refuses each rent-claimer collision on its own, and an executable allowance wallet', async () => {
  const keptMove = must(kept.expected.tokens[0], 'no kept move');
  const claimFrom: ExpectedStopAndHome = {
    ...kept.expected,
    kind: 'stop_and_home',
    rentClaimer: keptMove.from,
  };
  const claimTo: ExpectedStopAndHome = {
    ...kept.expected,
    kind: 'stop_and_home',
    rentClaimer: keptMove.to,
    opens: kept.expected.opens.filter((item) => item.account !== keptMove.to),
  };
  await refuse(kept.observed, claimFrom, 'invalid_expected');
  await refuse(kept.observed, claimTo, 'invalid_expected');

  const openedHome = opened.expected;
  const open = must(openedHome.opens[0], 'no open');
  const claimOpen: ExpectedStopAndHome = {
    ...openedHome,
    kind: 'stop_and_home',
    rentClaimer: open.account,
    tokens: openedHome.tokens.filter(
      (item) => item.to !== open.account && item.from !== open.account,
    ),
  };
  await refuse(opened.observed, claimOpen, 'invalid_expected');

  const closedHome = closed.expected;
  const wsol = must(
    closedHome.closes.find((item) => item.mint === WSOL),
    'no wrapped close',
  );
  const claimClose: ExpectedStopAndHome = {
    ...closedHome,
    kind: 'stop_and_home',
    rentClaimer: wsol.account,
    tokens: closedHome.tokens.filter(
      (item) => item.from !== wsol.account && item.to !== wsol.account,
    ),
  };
  await refuse(closed.observed, claimClose, 'invalid_expected');

  await refuse(
    mapAccount(setup.observed, setup.wallet, (account) => ({
      ...account,
      after: account.after === null ? null : { ...account.after, executable: true },
    })),
    setup.expected,
    'wrong_owner',
  );
});

it('refuses one wrong side of a move or an open, and a destination the observation omitted', async () => {
  const home = kept.expected;
  const move = must(home.tokens[0], 'no kept move');
  const existing = must(
    home.opens.find((item) => item.rentLamports === 0n),
    'no existing open',
  );
  const openOnly = {
    ...home,
    tokens: home.tokens.filter(
      (item) => item.to !== existing.account && item.from !== existing.account,
    ),
  };
  await refuse(
    mapToken(kept.observed, existing.account, 'before', (token) => ({
      ...token,
      owner: kept.wallet,
    })),
    openOnly,
    'wrong_owner',
  );
  await refuse(
    mapToken(kept.observed, existing.account, 'after', (token) => ({
      ...token,
      owner: kept.wallet,
    })),
    openOnly,
    'wrong_owner',
  );
  const moveOnly = {
    ...home,
    opens: home.opens.filter((item) => item.account !== move.to),
  };
  await refuse(
    mapToken(kept.observed, move.to, 'before', (token) => ({ ...token, owner: kept.wallet })),
    moveOnly,
    'wrong_owner',
  );
  await refuse(
    {
      ...kept.observed,
      accounts: kept.observed.accounts.filter((account) => account.address !== move.to),
    },
    { ...home, opens: home.opens.filter((item) => item.account !== move.to) },
    'account_not_observed',
  );
});

it('accepts a closed token account that held nothing', async () => {
  const home = closed.expected;
  const close = must(
    home.closes.find((item) => item.mint !== WSOL),
    'no token close',
  );
  const move = must(
    home.tokens.find((item) => item.from === close.account),
    'close was not moved',
  );
  const dest = requireAccount(closed.observed, move.to);
  const beforeAmount = dest.before?.token?.amount;
  if (beforeAmount === undefined) throw new Error('no destination balance');
  const emptied = mapToken(closed.observed, close.account, 'before', (token) => ({
    ...token,
    amount: 0n,
  }));
  const undone = mapToken(emptied, move.to, 'after', (token) => ({
    ...token,
    amount: beforeAmount,
  }));
  expect(
    await checkRootLedger(undone, {
      ...home,
      tokens: home.tokens.filter((item) => item.from !== close.account),
    }),
  ).toEqual({ ok: true, value: { fee: ROOT_FEE } });
});
