// What the second security review found, each shown on the real program
// where the program will do it: a transaction that also hands away another
// allowance, dust sent to an address before it is opened, and an account
// this version cannot read in full.

import {
  appendTransactionMessageInstruction,
  generateKeyPairSigner,
  getBase64Encoder,
  lamports,
  type Address,
  type Instruction,
} from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { expect, it } from 'vitest';

import {
  checkRootHome,
  checkRootLedger,
  checkRootStop,
  findAllowanceTokenAccount,
  getReplaceRoleKeyInstruction,
  matchesSetupStep,
  planMoveHome,
  planSetup,
  planStopAi,
  readAllowance,
  type ExpectedHome,
  type ExpectedSetup,
  type PlannedTransaction,
  type SetupPlan,
} from '../src';
import { Permission } from '../src/actions';
import { u16, u32 } from '../src/bytes';
import { SYSTEM_PROGRAM_ADDRESS } from '../src/program';
import { readSwigLayout } from '../src/state';
import { expectOk } from './harness/allowance';
import { betaInput, COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { findAction, patchBytes } from './harness/config-bytes';
import { decodePlanned, expectPlanned, sendAll, sendPlanned } from './harness/plan';
import {
  allowanceAccounts,
  expectedHome,
  expectedSetup,
  expectedStop,
  observeMain,
  planBeta,
  ROOT_FEE,
} from './harness/root';
import { mapAccount, mapToken, systemState } from './harness/root-edit';
import { accountData } from './harness/svm';
import { ata, lamportsOf, tokenBalance, USDC, USDT } from './harness/tokens';

const PASSED = { ok: true, value: { fee: ROOT_FEE } };
/** Just over an empty account's rent minimum: what dusting an address costs. */
const DUST = 900_000n;

function refused(reason: string) {
  return { ok: false, reason };
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}

function stopOf(beta: Beta): PlannedTransaction {
  return expectPlanned(
    planStopAi({
      config: beta.plan.accounts.config,
      by: 'main',
      key: beta.main.address,
      roleIds: [1, 2],
      rentClaimer: beta.main.address,
      computeBudget: COMPUTE,
    }),
  );
}

async function homeOf(beta: Beta): Promise<PlannedTransaction> {
  const { config, wallet } = beta.plan.accounts;
  return expectPlanned(
    await planMoveHome({
      config,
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
    }),
  );
}

/** A second allowance of the same main wallet, on the same chain. */
async function anotherAllowance(beta: Beta): Promise<SetupPlan> {
  const device = await generateKeyPairSigner();
  const plan = expectPlanned(await planSetup(betaInput(beta.main, device, [])));
  for (const outcome of await sendAll(beta.svm, plan.transactions, beta.main)) expectOk(outcome);
  return plan;
}

/** The planned transaction with one more instruction, as a faulty planner might build it. */
async function withExtra(
  svm: LiteSVM,
  planned: PlannedTransaction,
  extra: Instruction,
): Promise<PlannedTransaction> {
  const message = appendTransactionMessageInstruction(extra, planned.message);
  const changed = { ...planned, message } as PlannedTransaction;
  const { wire } = await decodePlanned(svm, changed);
  return { ...changed, size: getBase64Encoder().encode(wire).length };
}

function dust(svm: LiteSVM, at: Address, amount: bigint): void {
  svm.setAccount({
    address: at,
    programAddress: SYSTEM_PROGRAM_ADDRESS,
    data: new Uint8Array(),
    executable: false,
    lamports: lamports(amount),
    space: 0n,
  });
}

it('refuses a stop or a home that also hands another allowance to a stranger', async () => {
  for (const kind of ['stop', 'home'] as const) {
    const beta = await setUpBeta();
    const other = await anotherAllowance(beta);
    const stranger = (await generateKeyPairSigner()).address;
    const theft = getReplaceRoleKeyInstruction({
      swig: other.accounts.config,
      actingRoleId: 0,
      actingAuthority: beta.main.address,
      roleId: 0,
      authority: stranger,
    });
    const honest = kind === 'stop' ? stopOf(beta) : await homeOf(beta);
    const planned = await withExtra(beta.svm, honest, theft);
    const { config, wallet } = beta.plan.accounts;
    const before = accountData(beta.svm, config);
    const extra = await allowanceAccounts(wallet);
    const run = await observeMain(beta.svm, planned, beta.main, extra);
    // The program did it: the other allowance is the stranger's now, and
    // neither this account's bytes nor any balance says so.
    expect(readAllowance(accountData(beta.svm, other.accounts.config), 0n).root).toBe(stranger);
    const after = accountData(beta.svm, config);
    const bytes =
      kind === 'stop' ? checkRootStop(before, after, [1, 2]) : checkRootHome(before, after);
    expect(bytes.ok).toBe(true);
    const main = beta.main.address;
    const expected =
      kind === 'stop'
        ? expectedStop(main, config, wallet, main)
        : expectedHome(beta.svm, main, config, wallet, honest.effects, run.before);
    expect(await checkRootLedger(run.observed, expected)).toEqual(refused('authority_changed'));
  }
});

it('refuses a rent claimer whose contents the observation cannot show', async () => {
  const beta = await setUpBeta();
  const { config, wallet } = beta.plan.accounts;
  const main = beta.main.address;
  const run = await observeMain(beta.svm, stopOf(beta), beta.main, [wallet]);
  const claimer = (await generateKeyPairSigner()).address;
  const released = must(run.observed.accounts.find((account) => account.address === config));
  const rent = (released.before?.lamports ?? 0n) - (released.after?.lamports ?? 0n);
  // Edited: the freed rent goes to a third party, and so does not reach the main wallet.
  const given = (dataLength: number) => {
    const moved = mapAccount(run.observed, main, (account) => ({
      ...account,
      after: account.after && { ...account.after, lamports: account.after.lamports - rent },
    }));
    const state = { ...systemState(DUST), dataLength };
    return {
      ...moved,
      wallet: { ...moved.wallet, lamportsAfter: moved.wallet.lamportsAfter - rent },
      accounts: [
        ...moved.accounts,
        {
          address: claimer,
          before: state,
          after: { ...state, lamports: DUST + rent },
          userControlled: false,
        },
      ],
    };
  };
  const expected = expectedStop(main, config, wallet, claimer);
  expect(await checkRootLedger(given(0), expected)).toEqual(PASSED);
  expect(await checkRootLedger(given(200), expected)).toEqual(refused('authority_changed'));
});

it('brings tokens home to an address someone dusted before it was opened', async () => {
  for (const amount of [DUST, 10_000_000n]) {
    const beta = await setUpBeta();
    const { config, wallet } = beta.plan.accounts;
    const main = beta.main.address;
    const home = await ata(main, USDC);
    dust(beta.svm, home, amount);
    const planned = await homeOf(beta);
    const extra = await allowanceAccounts(wallet);
    const run = await observeMain(beta.svm, planned, beta.main, extra);
    const expected = expectedHome(beta.svm, main, config, wallet, planned.effects, run.before);
    expect(await checkRootLedger(run.observed, expected)).toEqual(PASSED);

    const opens = (rentLamports: bigint): ExpectedHome => ({
      ...expected,
      opens: expected.opens.map((open) =>
        open.account === home ? { ...open, rentLamports } : open,
      ),
    });
    const said = must(expected.opens.find((open) => open.account === home)).rentLamports;
    expect(await checkRootLedger(run.observed, opens(said + 1n))).toEqual(refused('wrong_amount'));
    const stranger = (await generateKeyPairSigner()).address;
    const taken = mapToken(run.observed, home, 'after', (token) => ({ ...token, owner: stranger }));
    expect(await checkRootLedger(taken, expected)).toEqual(refused('wrong_owner'));
  }
});

it('sets up an allowance at addresses someone dusted, or opened, beforehand', async () => {
  const beta = await planBeta();
  const { config, wallet } = beta.plan.accounts;
  dust(beta.svm, await findAllowanceTokenAccount(wallet, USDC), DUST);
  dust(beta.svm, await findAllowanceTokenAccount(wallet, USDT), 10_000_000n);
  const first = must(beta.plan.transactions[0]);
  const extra = [beta.input.device, ...(await allowanceAccounts(wallet))];
  const run = await observeMain(beta.svm, first, beta.main, extra);
  const expected = expectedSetup(beta.svm, first, run.before, beta.input, config, wallet, true);
  expect(expected.lamportGains.some((gain) => gain.lamports === 0n)).toBe(true);
  expect(await checkRootLedger(run.observed, expected)).toEqual(PASSED);
});

it('refuses a setup whose token accounts are not whose they should be', async () => {
  const beta = await planBeta();
  const { config, wallet } = beta.plan.accounts;
  const first = must(beta.plan.transactions[0]);
  const extra = [beta.input.device, ...(await allowanceAccounts(wallet))];
  const run = await observeMain(beta.svm, first, beta.main, extra);
  const expected = expectedSetup(beta.svm, first, run.before, beta.input, config, wallet, true);
  const stranger = (await generateKeyPairSigner()).address;
  const credit = must(expected.tokens.find((token) => token.mint === USDC));
  const from = credit.from ?? stranger;
  // Edited on both sides alike, so nothing looks like a change of hands.
  const both = (at: Address, change: Partial<{ owner: Address; mint: Address }>) =>
    mapToken(
      mapToken(run.observed, at, 'before', (token) => ({ ...token, ...change })),
      at,
      'after',
      (token) => ({ ...token, ...change }),
    );
  expect(await checkRootLedger(both(from, { owner: stranger }), expected)).toEqual(
    refused('wrong_owner'),
  );
  expect(await checkRootLedger(both(from, { mint: USDT }), expected)).toEqual(
    refused('wrong_mint'),
  );
  const opened = mapAccount(run.observed, credit.to, (account) => {
    const token = account.after?.token;
    if (!account.after || !token) throw new Error('not opened');
    const was = { ...account.after, token: { ...token, owner: stranger, amount: 0n } };
    return { ...account, before: was };
  });
  const free: ExpectedSetup = {
    ...expected,
    lamportGains: expected.lamportGains.map((gain) =>
      gain.address === credit.to ? { ...gain, lamports: 0n } : gain,
    ),
  };
  expect(await checkRootLedger(opened, free)).toEqual(refused('wrong_owner'));
});

it('leaves a wallet alone that a risen rent put below the minimum', async () => {
  const beta = await setUpBeta();
  const { config, wallet } = beta.plan.accounts;
  const main = beta.main.address;
  const planned = await homeOf(beta);
  const run = await observeMain(beta.svm, planned, beta.main, await allowanceAccounts(wallet));
  const expected = expectedHome(beta.svm, main, config, wallet, planned.effects, run.before);
  expect(expected.solHome).toBe(0n);
  const risen = { ...expected, rentExemptMinimum: expected.rentExemptMinimum * 2n };
  expect(await checkRootLedger(run.observed, risen)).toEqual(PASSED);
});

it('lets a user leave an account this version cannot read in full', async () => {
  const beta = await setUpBeta();
  const { config } = beta.plan.accounts;
  // The root's `All`, which has no body, relabelled as an action that needs one.
  const unreadable = (data: Uint8Array) => {
    const action = findAction(data, 0, Permission.All);
    if (action === null) throw new Error('no action');
    return patchBytes(data, action.header, u16(Permission.Program));
  };
  const before = unreadable(accountData(beta.svm, config));
  expect(() => readAllowance(before, 0n)).toThrow();
  expect(checkRootHome(before, before)).toEqual({ ok: true, value: { kept: [0, 1, 2] } });
  expectOk(await sendPlanned(beta.svm, stopOf(beta), beta.main));
  const after = unreadable(accountData(beta.svm, config));
  expect(checkRootStop(before, after, [1, 2])).toEqual({ ok: true, value: { kept: [0] } });
});

it('refuses two roles with one id', async () => {
  const beta = await setUpBeta();
  const data = accountData(beta.svm, beta.plan.accounts.config);
  const second = must(readSwigLayout(data).roles.find((role) => role.id === 2));
  const twice = patchBytes(data, second.start + 8, u32(1));
  expect(await matchesSetupStep(twice, beta.plan.preset, { trade: true, pay: true })).toEqual({
    ok: false,
    difference: { code: 'unexpected_role', roleId: 1 },
  });
});
