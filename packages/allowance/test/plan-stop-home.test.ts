// Stop AI and Move AI funds home, planned and run on the real program: the
// root's path, the device's own path (which must name the rent claimer),
// and both together in one transaction for the beta configuration.

import { describe, expect, it } from 'vitest';

import {
  planMoveHome,
  planStopAi,
  planStopAndHome,
  readAllowance,
  SwigErrorCode,
  WRAPPED_SOL_MINT,
  type HomeInput,
  type StopInput,
} from '../src';
import { expectOk, expectRefused } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { expectPlanned, sendAll, sendPlanned } from './harness/plan';
import { accountData } from './harness/svm';
import { ata, lamportsOf, setTokenAccount, tokenBalance, USDC, USDT } from './harness/tokens';

function stopInput(beta: Beta, change: Partial<StopInput> = {}): StopInput {
  return {
    config: beta.plan.accounts.config,
    by: 'main',
    key: beta.main.address,
    roleIds: [1, 2],
    rentClaimer: beta.main.address,
    computeBudget: COMPUTE,
    ...change,
  };
}

async function homeInput(beta: Beta, change: Partial<HomeInput> = {}): Promise<HomeInput> {
  const { svm } = beta;
  const wallet = beta.plan.accounts.wallet;
  return {
    config: beta.plan.accounts.config,
    main: beta.main.address,
    tokens: [
      { mint: USDC, decimals: 6, amount: tokenBalance(svm, await ata(wallet, USDC)) },
      { mint: USDT, decimals: 6, amount: tokenBalance(svm, await ata(wallet, USDT)) },
    ],
    unwrapSol: true,
    closeTokenAccounts: true,
    walletLamports: lamportsOf(svm, wallet),
    rentExemptMinimum: svm.minimumBalanceForRentExemption(0n),
    computeBudget: COMPUTE,
    ...change,
  };
}

function roleIds(beta: Beta): number[] {
  const data = accountData(beta.svm, beta.plan.accounts.config);
  return readAllowance(data, 0n).roles.map((r) => r.id);
}

describe('Stop AI', () => {
  it('the root removes both roles in one transaction', async () => {
    const beta = await setUpBeta();
    const stop = expectPlanned(planStopAi(stopInput(beta)));
    expectOk(await sendPlanned(beta.svm, stop, beta.main));
    expect(roleIds(beta)).toEqual([0]);
    expect(stop.size).toMatchInlineSnapshot(`334`);
  });

  it('the device’s own removal is refused unless it names the rent claimer', async () => {
    const beta = await setUpBeta();
    const device = { by: 'device' as const, key: beta.device.address };
    const unnamed = expectPlanned(planStopAi(stopInput(beta, { ...device, rentClaimer: null })));
    expectRefused(await sendPlanned(beta.svm, unnamed, beta.device), {
      custom: SwigErrorCode.InvalidRentClaimerDestination,
    });
    const named = expectPlanned(planStopAi(stopInput(beta, device)));
    expectOk(await sendPlanned(beta.svm, named, beta.device));
    expect(roleIds(beta)).toEqual([0]);
  });

  it('refuses to plan removing the root', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    expect(planStopAi(stopInput(beta, { roleIds: [0] }))).toEqual({
      ok: false,
      refusal: { code: 'invalid_input' },
    });
  });
});

describe('Move AI funds home', () => {
  it('brings every token and the SOL home, together with Stop AI, in one transaction', async () => {
    const beta = await setUpBeta();
    const { svm } = beta;
    const mainSol = lamportsOf(svm, beta.main.address);
    const plan = expectPlanned(
      await planStopAndHome({ stop: stopInput(beta), home: await homeInput(beta) }),
    );
    expect(plan.map((t) => [t.size, t.effects.length])).toMatchInlineSnapshot(`
      [
        [
          762,
          10,
        ],
      ]
    `);
    for (const outcome of await sendAll(svm, plan, beta.main)) {
      expectOk(outcome);
    }
    const wallet = beta.plan.accounts.wallet;
    expect(roleIds(beta)).toEqual([0]);
    // The token accounts are closed, their rent home; what stays is said, with why.
    for (const mint of [USDC, USDT]) {
      expect(svm.getAccount(await ata(wallet, mint)).exists).toBe(false);
    }
    expect(plan[0]?.effects.at(-1)).toEqual({
      kind: 'left_behind',
      items: [
        {
          what: 'swig_account',
          account: beta.plan.accounts.config,
          reason: 'kept_for_the_allowance',
        },
        { what: 'wallet_minimum', account: wallet, reason: 'rent_exempt_minimum' },
        { what: 'unlisted_tokens', owner: wallet, reason: 'not_listed' },
      ],
    });
    expect(tokenBalance(svm, await ata(beta.main.address, USDT))).toBe(100n * 1_000_000n);
    expect(svm.getAccount(await ata(wallet, WRAPPED_SOL_MINT)).exists).toBe(false);
    expect(lamportsOf(svm, wallet)).toBe(svm.minimumBalanceForRentExemption(0n));
    expect(lamportsOf(svm, beta.main.address)).toBeGreaterThan(mainSol);
  });

  it('brings the last base unit home: an account that still holds one cannot be closed', async () => {
    const beta = await setUpBeta();
    const input = await homeInput(beta);
    const wallet = beta.plan.accounts.wallet;
    const dust = async (amount: bigint) => {
      setTokenAccount(beta.svm, await ata(wallet, USDC), USDC, wallet, amount);
      const tokens = input.tokens.map((t) => (t.mint === USDC ? { ...t, amount } : t));
      return expectPlanned(await planMoveHome({ ...input, tokens }));
    };
    const moved = (plan: Awaited<ReturnType<typeof dust>>) =>
      plan.effects.flatMap((e) => (e.kind === 'move_token' ? [[e.mint, e.amount]] : []));
    expect(moved(await dust(0n))).not.toContainEqual([USDC, 0n]);
    const one = await dust(1n);
    expect(moved(one)).toContainEqual([USDC, 1n]);
    expectOk(await sendPlanned(beta.svm, one, beta.main));
  });

  it('keeps the token accounts open when asked, and says so', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const wallet = beta.plan.accounts.wallet;
    const home = expectPlanned(
      await planMoveHome(await homeInput(beta, { closeTokenAccounts: false, unwrapSol: false })),
    );
    expectOk(await sendPlanned(beta.svm, home, beta.main));
    const [usdc, usdt] = [await ata(wallet, USDC), await ata(wallet, USDT)];
    expect(beta.svm.getAccount(usdc).exists).toBe(true);
    expect(tokenBalance(beta.svm, usdc)).toBe(0n);
    expect(home.effects.at(-1)).toEqual({
      kind: 'left_behind',
      items: [
        {
          what: 'swig_account',
          account: beta.plan.accounts.config,
          reason: 'kept_for_the_allowance',
        },
        { what: 'wallet_minimum', account: wallet, reason: 'rent_exempt_minimum' },
        { what: 'token_account', account: usdc, mint: USDC, reason: 'kept_open' },
        { what: 'token_account', account: usdt, mint: USDT, reason: 'kept_open' },
        { what: 'wrapped_sol', reason: 'not_asked' },
        { what: 'unlisted_tokens', owner: wallet, reason: 'not_listed' },
      ],
    });
  });

  it('with nothing to move, refuses alone and is Stop AI alone together', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const empty = await homeInput(beta, {
      tokens: [],
      unwrapSol: false,
      walletLamports: beta.svm.minimumBalanceForRentExemption(0n),
    });
    expect(await planMoveHome(empty)).toEqual({ ok: false, refusal: { code: 'nothing_to_do' } });
    const stopOnly = expectPlanned(
      await planStopAndHome({ stop: stopInput(beta, { roleIds: [1] }), home: empty }),
    );
    expect(stopOnly.flatMap((t) => t.effects.map((e) => e.kind))).toEqual(['remove_role']);
  });

  it('refuses a stop and a move for different allowances', async () => {
    const beta = await setUpBeta({ contacts: 0 });
    const other = await setUpBeta({ contacts: 0 });
    const result = await planStopAndHome({
      stop: stopInput(beta, { roleIds: [1] }),
      home: await homeInput(other),
    });
    expect(result).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
  });
});
