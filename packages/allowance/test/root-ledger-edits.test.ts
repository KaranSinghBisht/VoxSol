// One field changed on an observation the real program produced, or on the
// expected object. The program will not emit these; each test says it is edited.
// The transactions that pass are in root-ledger.test.ts.

import { generateKeyPairSigner, lamports, type Address } from '@solana/kit';
import type { ObservedChange } from '@voxsol/solana/observe';
import { beforeAll, expect, it } from 'vitest';

import {
  checkRootLedger,
  getSetRentClaimerInstruction,
  planMoveHome,
  planStopAi,
  TOKEN_PROGRAM_ADDRESS,
  type ExpectedHome,
  type ExpectedRootLedger,
  type ExpectedSetup,
  type ExpectedStop,
  type HomeInput,
  type RootRefusal,
} from '../src';
import { SYSTEM_PROGRAM_ADDRESS } from '../src/program';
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
import {
  appendAccount,
  followWallet,
  lamportsAfter,
  mapAccount,
  mapAfter,
  mapBefore,
  mapToken,
  requireAccount,
  systemState,
  tokenDelta,
} from './harness/root-edit';
import { PRIORITY_FEE, send } from './harness/svm';
import { ata, lamportsOf, setTokenAccount, tokenBalance, USDC, USDT } from './harness/tokens';
import { getCloseAccountInstruction } from '@solana-program/token';

interface Held {
  readonly observed: ObservedChange;
  readonly expected: ExpectedRootLedger;
  readonly config: Address;
  readonly wallet: Address;
  readonly main: Address;
  readonly device: Address;
  readonly claimer: Address;
}

let setup: Held;
let stopped: Held;
let third: Held;
let closed: Held;
let kept: Held;
let opened: Held;
let endowed: Held;
let stranger: Address;

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(what);
  return value;
}

function asSetup(held: Held): ExpectedSetup {
  if (held.expected.kind !== 'setup') throw new Error('not a setup');
  return held.expected;
}

function asStop(held: Held): ExpectedStop {
  if (held.expected.kind !== 'stop') throw new Error('not a stop');
  return held.expected;
}

function asHome(held: Held): ExpectedHome {
  if (held.expected.kind !== 'home') throw new Error('not a home');
  return held.expected;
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
) {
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
    device: beta.device.address,
    claimer: beta.main.address,
  } satisfies Held;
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
  setup = {
    observed: run.observed,
    expected,
    config,
    wallet,
    main: beta.input.main,
    device: beta.input.device,
    claimer: beta.input.main,
  };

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
  stopped = {
    observed: stoppedRun.observed,
    expected: stopExpected,
    config: betaStop.plan.accounts.config,
    wallet: betaStop.plan.accounts.wallet,
    main: betaStop.main.address,
    device: betaStop.device.address,
    claimer: betaStop.main.address,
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
    device: made.device.address,
    claimer: claimer.address,
  };

  closed = await holdHome();
  kept = await holdHome({ unwrapSol: false, closeTokenAccounts: false });
  endowed = await holdHome({}, (fresh) => {
    fresh.svm.airdrop(fresh.plan.accounts.wallet, lamports(SOL / 100n));
  });
  expect(asHome(endowed).solHome).toBe(SOL / 100n);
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

it('refuses a setup whose funding, fee or expected object is one step off', async () => {
  // Edited expected, except the fee and the main-wallet lamports, which are an edited observation.
  const funded = asSetup(setup);
  const gain = must(funded.lamportGains[0], 'no gain');
  const higher = funded.lamportGains.map((item, index) =>
    index === 0 ? { ...item, lamports: item.lamports + 1n } : item,
  );
  const lower = funded.lamportGains.map((item, index) =>
    index === 0 ? { ...item, lamports: item.lamports - 1n } : item,
  );
  await refuse(setup.observed, { ...funded, lamportGains: higher }, 'wrong_amount');
  await refuse(setup.observed, { ...funded, lamportGains: lower }, 'wrong_amount');
  await refuse(
    setup.observed,
    { ...funded, maxPriorityFeeLamports: PRIORITY_FEE - 1n },
    'fee_too_high',
  );
  await refuse(
    followWallet(lamportsAfter(setup.observed, setup.main, -1n), setup.main),
    funded,
    'fee_too_high',
  );
  await refuse(
    followWallet(lamportsAfter(setup.observed, setup.main, 1n), setup.main),
    funded,
    'unexpected_lamports',
  );
  await refuse(
    setup.observed,
    { ...funded, lamportGains: [...funded.lamportGains, gain] },
    'invalid_expected',
  );
  await refuse(
    setup.observed,
    { ...funded, lamportGains: [...funded.lamportGains, { address: setup.main, lamports: 1n }] },
    'invalid_expected',
  );
  const credit = must(funded.tokens[0], 'no credit');
  await refuse(setup.observed, { ...funded, tokens: [credit, credit] }, 'invalid_expected');
  const created = must(funded.createdTokenAccounts[0], 'no created account');
  await refuse(
    setup.observed,
    {
      ...funded,
      lamportGains: funded.lamportGains.filter((item) => item.address !== created.account),
    },
    'invalid_expected',
  );
  await refuse(
    setup.observed,
    {
      ...funded,
      createdTokenAccounts: funded.createdTokenAccounts.map((item, index) =>
        index === 0 ? { ...item, owner: setup.main } : item,
      ),
    },
    'inconsistent_addresses',
  );
  await refuse(
    setup.observed,
    {
      ...funded,
      tokens: funded.tokens.map((item, index) =>
        index === 0 ? { ...item, to: setup.main } : item,
      ),
    },
    'inconsistent_addresses',
  );
  const fromIndex = funded.tokens.findIndex((item) => item.from !== null);
  await refuse(
    setup.observed,
    {
      ...funded,
      tokens: funded.tokens.map((item, index) =>
        index === fromIndex ? { ...item, from: setup.wallet } : item,
      ),
    },
    'inconsistent_addresses',
  );
  await refuse(setup.observed, { ...funded, id: new Uint8Array(32) }, 'inconsistent_addresses');
  await refuse(setup.observed, { kind: 'stop' } as ExpectedRootLedger, 'invalid_expected');
  await refuse(
    { ...setup.observed, fee: { ...setup.observed.fee, payer: setup.device } },
    funded,
    'fee_payer',
  );
  await refuse(
    { ...setup.observed, fee: { ...setup.observed.fee, paidByUser: false } },
    funded,
    'fee_payer',
  );
  await refuse(
    { ...setup.observed, fee: { ...setup.observed.fee, base: 10_000n } },
    funded,
    'extra_signature',
  );
  await refuse(
    stopped.observed,
    { ...asStop(stopped), wallet: stopped.main },
    'inconsistent_addresses',
  );
});

it('refuses an edited setup observation: a stranger, a bad token account, a missing account', async () => {
  // Edited observations from here on, unless the expected object is what changes.
  const funded = asSetup(setup);
  const bare = (before: bigint, after: bigint) =>
    appendAccount(setup.observed, stranger, systemState(before), systemState(after));
  await refuse(bare(1n, 2n), funded, 'unexpected_lamports');
  await refuse(
    appendAccount(
      setup.observed,
      stranger,
      { ...systemState(1n), token: null, dataLength: 165 },
      {
        ...systemState(1n),
        dataLength: 165,
        token: {
          mint: USDC,
          owner: stranger,
          amount: 1n,
          delegate: null,
          delegatedAmount: 0n,
          isNative: false,
          closeAuthority: null,
          extensions: new Uint8Array(),
        },
      },
    ),
    funded,
    'unexpected_tokens',
  );
  await refuse(
    appendAccount(setup.observed, stranger, null, systemState(0n)),
    funded,
    'unexpected_lamports',
  );
  const same = {
    mint: USDC,
    owner: stranger,
    amount: 0n,
    delegate: null,
    delegatedAmount: 0n,
    isNative: false,
    closeAuthority: null,
    extensions: new Uint8Array(),
  };
  await refuse(
    appendAccount(
      setup.observed,
      stranger,
      { ...systemState(1n), dataLength: 165, token: same },
      { ...systemState(1n), dataLength: 166, token: same },
    ),
    funded,
    'authority_changed',
  );
  expect(
    await checkRootLedger(appendAccount(setup.observed, stranger, null, null), funded),
  ).toEqual({ ok: true, value: { fee: ROOT_FEE } });

  const created = must(funded.createdTokenAccounts[0], 'no created account');
  const otherMint = created.mint === USDC ? USDT : USDC;
  await refuse(
    mapToken(setup.observed, created.account, 'after', (token) => ({
      ...token,
      owner: setup.main,
    })),
    funded,
    'wrong_owner',
  );
  await refuse(
    mapToken(setup.observed, created.account, 'after', (token) => ({ ...token, mint: otherMint })),
    funded,
    'wrong_mint',
  );
  await refuse(
    mapToken(setup.observed, created.account, 'after', (token) => ({
      ...token,
      delegate: setup.main,
    })),
    funded,
    'authority_changed',
  );
  await refuse(
    mapToken(setup.observed, created.account, 'after', (token) => ({
      ...token,
      closeAuthority: setup.main,
    })),
    funded,
    'authority_changed',
  );
  await refuse(
    mapAfter(setup.observed, created.account, (after) => ({
      ...after,
      programOwner: SYSTEM_PROGRAM_ADDRESS,
    })),
    funded,
    'wrong_owner',
  );
  await refuse(
    mapAfter(setup.observed, setup.device, (after) => ({
      ...after,
      programOwner: TOKEN_PROGRAM_ADDRESS,
    })),
    funded,
    'wrong_owner',
  );
  await refuse(
    mapAfter(setup.observed, setup.config, (after) => ({
      ...after,
      programOwner: SYSTEM_PROGRAM_ADDRESS,
    })),
    funded,
    'wrong_owner',
  );
  await refuse(
    tokenDelta(setup.observed, setup.main, USDC, setup.main, 1n, 2n),
    funded,
    'unexpected_tokens',
  );
  await refuse(
    {
      ...setup.observed,
      accounts: setup.observed.accounts.filter((account) => account.address !== created.account),
    },
    funded,
    'account_not_observed',
  );
  await refuse(
    {
      ...setup.observed,
      accounts: setup.observed.accounts.filter((account) => account.address !== setup.config),
    },
    {
      ...funded,
      lamportGains: funded.lamportGains.filter((item) => item.address !== setup.config),
    },
    'account_not_observed',
  );
  await refuse(
    { ...setup.observed, authorityChanges: [{ address: setup.main, change: 'delegate' }] },
    funded,
    'authority_changed',
  );
});

it('refuses a setup token leg that is missing, short, or carrying lamports', async () => {
  // Edited observation. The destination and the source are accounts the plan named.
  const funded = asSetup(setup);
  const credit = funded.tokens.find((item) => item.from !== null);
  if (credit === undefined || credit.from === null) throw new Error('no debit');
  await refuse(
    {
      ...setup.observed,
      accounts: setup.observed.accounts.filter((account) => account.address !== credit.from),
    },
    funded,
    'account_not_observed',
  );
  const source = requireAccount(setup.observed, credit.from);
  const beforeAmount = source.before?.token?.amount;
  if (beforeAmount === undefined) throw new Error('no source token');
  await refuse(
    mapToken(setup.observed, credit.from, 'after', (token) => ({ ...token, amount: beforeAmount })),
    funded,
    'wrong_amount',
  );
  await refuse(lamportsAfter(setup.observed, credit.from, 1n), funded, 'unexpected_lamports');
  const arrived = requireAccount(setup.observed, credit.to).after?.token?.amount;
  if (arrived === undefined) throw new Error('no arrival');
  await refuse(
    mapToken(setup.observed, credit.to, 'after', (token) => ({ ...token, amount: arrived - 1n })),
    funded,
    'wrong_amount',
  );
  // A wrap has no source leg. Dropping it from the expected list and clearing
  // its token leaves a created account that is not a token account.
  const wrap = funded.tokens.find((item) => item.from === null);
  if (wrap === undefined) throw new Error('no wrap');
  const created = funded.createdTokenAccounts.find((item) => item.account === wrap.to);
  if (created === undefined) throw new Error('wrap was not created');
  await refuse(
    mapAfter(setup.observed, created.account, (after) => ({ ...after, token: null })),
    { ...funded, tokens: funded.tokens.filter((item) => item.to !== created.account) },
    'wrong_owner',
  );
});

it('refuses an edited stop or move home', async () => {
  // Edited observations, and a few edited expected lists.
  await refuse(
    tokenDelta(stopped.observed, stopped.config, USDC, stopped.wallet, 1n, 2n),
    stopped.expected,
    'unexpected_tokens',
  );
  const configSide = requireAccount(stopped.observed, stopped.config);
  const mainSide = requireAccount(stopped.observed, stopped.main);
  const configBefore = configSide.before;
  const mainBefore = mainSide.before;
  if (configBefore === null || mainBefore === null) throw new Error('stop sides missing');
  const grown = mapAfter(
    mapAfter(stopped.observed, stopped.config, (after) => ({
      ...after,
      lamports: configBefore.lamports + 1n,
    })),
    stopped.main,
    (after) => ({ ...after, lamports: mainBefore.lamports - ROOT_FEE - 1n }),
  );
  await refuse(followWallet(grown, stopped.main), stopped.expected, 'unexpected_lamports');
  // A role removal may change the config's length. This edited observation still passes.
  expect(
    await checkRootLedger(
      mapAfter(stopped.observed, stopped.config, (after) => ({
        ...after,
        dataLength: after.dataLength + 1,
      })),
      stopped.expected,
    ),
  ).toEqual({ ok: true, value: { fee: ROOT_FEE } });

  await refuse(
    lamportsAfter(third.observed, third.claimer, 1n),
    third.expected,
    'unexpected_lamports',
  );
  await refuse(
    tokenDelta(third.observed, third.claimer, USDC, third.claimer, 0n, 1n),
    third.expected,
    'unexpected_tokens',
  );

  const home = asHome(closed);
  await refuse(
    mapAfter(closed.observed, closed.config, (after) => ({
      ...after,
      lamports: after.lamports - 1n,
    })),
    home,
    'unexpected_lamports',
  );
  await refuse(
    mapAfter(closed.observed, closed.config, (after) => ({
      ...after,
      dataLength: after.dataLength + 1,
    })),
    home,
    'authority_changed',
  );
  const minimum = home.rentExemptMinimum;
  await refuse(
    mapAfter(closed.observed, closed.wallet, (after) => ({ ...after, lamports: minimum - 1n })),
    { ...home, solHome: 1n },
    'wallet_below_rent',
  );
  const closing = must(home.closes[0], 'no close');
  await refuse(
    mapAccount(closed.observed, closing.account, (account) => ({
      ...account,
      after: account.before,
    })),
    home,
    'not_closed',
  );
  await refuse(
    mapToken(closed.observed, closing.account, 'before', (token) => ({
      ...token,
      owner: closed.main,
    })),
    home,
    'wrong_owner',
  );
  await refuse(
    mapToken(closed.observed, closing.account, 'before', (token) => ({
      ...token,
      mint: token.mint === USDC ? USDT : USDC,
    })),
    home,
    'wrong_mint',
  );
  await refuse(
    mapBefore(closed.observed, closing.account, (before) => ({ ...before, token: null })),
    home,
    'wrong_owner',
  );

  const keptHome = asHome(kept);
  const move = must(keptHome.tokens[0], 'no move');
  const destination = requireAccount(kept.observed, move.to);
  const started = destination.before?.token?.amount;
  if (started === undefined || destination.after?.token === null) throw new Error('no destination');
  await refuse(
    mapToken(kept.observed, move.to, 'after', (token) => ({ ...token, amount: started })),
    keptHome,
    'wrong_amount',
  );
  await refuse(
    tokenDelta(kept.observed, kept.wallet, USDC, kept.wallet, 1n, 2n),
    keptHome,
    'unexpected_tokens',
  );
  await refuse(lamportsAfter(kept.observed, move.from, -1n), keptHome, 'unexpected_lamports');
  await refuse(
    appendAccount(kept.observed, stranger, systemState(1n), systemState(2n)),
    keptHome,
    'unexpected_lamports',
  );
  const existing = keptHome.opens.find(
    (item) => requireAccount(kept.observed, item.account).before !== null,
  );
  const open = must(existing, 'no existing open');
  const wrongMint = open.mint === USDC ? USDT : USDC;
  const minted = mapToken(kept.observed, open.account, 'before', (token) => ({
    ...token,
    mint: wrongMint,
  }));
  await refuse(
    mapToken(minted, open.account, 'after', (token) => ({ ...token, mint: wrongMint })),
    keptHome,
    'wrong_mint',
  );
  await refuse(lamportsAfter(kept.observed, open.account, 1n), keptHome, 'unexpected_lamports');

  const source = move.from;
  await refuse(
    mapToken(kept.observed, source, 'after', (token) => ({ ...token, delegate: kept.main })),
    keptHome,
    'authority_changed',
  );
  await refuse(
    mapToken(kept.observed, source, 'after', (token) => ({ ...token, owner: kept.main })),
    keptHome,
    'authority_changed',
  );
  await refuse(
    mapToken(kept.observed, source, 'after', (token) => ({ ...token, closeAuthority: kept.main })),
    keptHome,
    'authority_changed',
  );
  await refuse(
    mapToken(kept.observed, source, 'after', (token) => ({ ...token, delegatedAmount: 1n })),
    keptHome,
    'authority_changed',
  );
  await refuse(
    mapToken(kept.observed, source, 'after', (token) => ({
      ...token,
      extensions: Uint8Array.of(1),
    })),
    keptHome,
    'authority_changed',
  );
  await refuse(
    mapToken(kept.observed, source, 'after', (token) => ({ ...token, mint: wrongMint })),
    keptHome,
    'wrong_mint',
  );
  await refuse(
    mapAfter(kept.observed, source, (after) => ({
      ...after,
      programOwner: SYSTEM_PROGRAM_ADDRESS,
    })),
    keptHome,
    'authority_changed',
  );
  await refuse(
    mapAfter(kept.observed, source, (after) => ({ ...after, token: null })),
    keptHome,
    'authority_changed',
  );

  const endowedHome = asHome(endowed);
  const walletBefore = requireAccount(endowed.observed, endowed.wallet).before;
  if (walletBefore === null) throw new Error('wallet missing');
  await refuse(
    mapAfter(endowed.observed, endowed.wallet, () => walletBefore),
    endowedHome,
    'wrong_amount',
  );

  const fresh = asHome(opened).opens.find(
    (item) => requireAccount(opened.observed, item.account).before === null,
  );
  const created = must(fresh, 'no new open');
  await refuse(
    mapToken(opened.observed, created.account, 'after', (token) => ({
      ...token,
      owner: opened.wallet,
    })),
    asHome(opened),
    'wrong_owner',
  );
  await refuse(
    mapToken(opened.observed, created.account, 'after', (token) => ({ ...token, mint: wrongMint })),
    asHome(opened),
    'wrong_mint',
  );
  await refuse(
    mapToken(opened.observed, created.account, 'after', (token) => ({
      ...token,
      delegate: opened.main,
    })),
    asHome(opened),
    'authority_changed',
  );
  await refuse(
    mapToken(opened.observed, created.account, 'after', (token) => ({
      ...token,
      closeAuthority: opened.main,
    })),
    asHome(opened),
    'authority_changed',
  );
  await refuse(
    mapAfter(opened.observed, created.account, (after) => ({
      ...after,
      programOwner: SYSTEM_PROGRAM_ADDRESS,
    })),
    asHome(opened),
    'wrong_owner',
  );
  await refuse(
    mapAfter(opened.observed, created.account, (after) => ({ ...after, token: null })),
    asHome(opened),
    'wrong_owner',
  );

  await refuse(closed.observed, { ...home, closes: [closing, closing] }, 'invalid_expected');
  const opening = must(home.opens[0], 'no open');
  await refuse(closed.observed, { ...home, opens: [opening, opening] }, 'invalid_expected');
  const moving = must(home.tokens[0], 'no home token');
  await refuse(closed.observed, { ...home, tokens: [moving, ...home.tokens] }, 'invalid_expected');
});
