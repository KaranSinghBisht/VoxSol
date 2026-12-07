// Role 1, "trade": the device key may sign only for the swap program
// (Jupiter's address, here holding the stand-in), and spend each token only
// up to a per-window cap and a total.

import { generateKeyPairSigner, type Address } from '@solana/kit';
import { getTransferInstruction } from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSwigState,
  getSignInstruction,
  SwigErrorCode,
  tradeRoleActions,
  type DecodedAction,
} from '../src';
import {
  addRole,
  defaultTradeActions,
  DEFAULT_TRADE,
  DOLLAR,
  expectOk,
  expectRefused,
  makeAllowance,
  SOL,
  TEST_WINDOW,
  type Allowance,
} from './harness/allowance';
import { makePool, standinSwap, type Pool } from './harness/standin';
import { accountData, send } from './harness/svm';
import { fundAta, OTHER, tokenBalance, USDC, USDT, WSOL } from './harness/tokens';

let a: Allowance;
let pool: Pool;
let usdtOut: Address;

beforeEach(async () => {
  a = await makeAllowance();
  pool = await makePool(a.svm);
  usdtOut = a.wallet.usdt;
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
});

function swap(inMint: Address, from: Address, outMint: Address, to: Address, amountIn: bigint) {
  const ix = standinSwap({
    pool,
    user: a.swig.wallet,
    inMint,
    outMint,
    from,
    to,
    amountIn,
    amountOut: amountIn,
  });
  return send(a.svm, a.device, [
    getSignInstruction({
      swig: a.swig.config,
      wallet: a.swig.wallet,
      roleId: 1,
      authority: a.device,
      inner: [ix],
    }),
  ]);
}

function limitsFor(mint: Address): DecodedAction[] {
  const state = decodeSwigState(accountData(a.svm, a.swig.config));
  const role = state.roles.find((r) => r.id === 1);
  return (role?.actions ?? []).filter((x) => 'mint' in x && x.mint === mint);
}

describe('the trade role', () => {
  it('buys within the cap, charged to the token that leaves', async () => {
    const bought = await swap(USDC, a.wallet.usdc, WSOL, a.wallet.wsol, 4n * DOLLAR);
    expectOk(bought);
    expect([bought.size, bought.accounts]).toMatchInlineSnapshot(`
      [
        560,
        12,
      ]
    `);
    expect(tokenBalance(a.svm, a.wallet.usdc)).toBe(96n * DOLLAR);
    const [recurring, total] = limitsFor(USDC);
    expect(recurring).toMatchObject({ kind: 'tokenRecurringLimit', current: 6n * DOLLAR });
    expect(total).toMatchObject({ kind: 'tokenLimit', remaining: 21n * DOLLAR });
    // What arrived (wrapped SOL) is not counted against the SOL cap.
    expect(limitsFor(WSOL)[0]).toMatchObject({ current: SOL / 10n });
  });

  it('sells too: selling SOL is charged to the SOL cap', async () => {
    expectOk(await swap(WSOL, a.wallet.wsol, USDC, a.wallet.usdc, SOL / 20n));
    expect(limitsFor(WSOL)[0]).toMatchObject({ current: SOL / 20n });
    expect(limitsFor(USDC)[0]).toMatchObject({ current: 10n * DOLLAR });
  });

  it('refuses a swap over the per-window cap with InsufficientFunds', async () => {
    expectRefused(await swap(USDC, a.wallet.usdc, USDT, usdtOut, 10n * DOLLAR + 1n), {
      builtin: 'InsufficientFunds',
    });
    expect(tokenBalance(a.svm, a.wallet.usdc)).toBe(100n * DOLLAR);
  });

  it('refuses a token the role has no cap for', async () => {
    expectRefused(await swap(OTHER, a.wallet.other, USDC, a.wallet.usdc, 1n), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });

  it('refuses any program but the swap program, even the token program', async () => {
    const thief = await generateKeyPairSigner();
    const theirs = await fundAta(a.svm, thief.address, USDC, 0n);
    const transfer = getTransferInstruction({
      source: a.wallet.usdc,
      destination: theirs,
      authority: a.swig.wallet,
      amount: 1n,
    });
    const ix = getSignInstruction({
      swig: a.swig.config,
      wallet: a.swig.wallet,
      roleId: 1,
      authority: a.device,
      inner: [transfer],
    });
    expectRefused(await send(a.svm, a.device, [ix]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });

  it('does not check where the output goes: a swap can pay a stranger', async () => {
    const stranger = await generateKeyPairSigner();
    const theirs = await fundAta(a.svm, stranger.address, USDT, 0n);
    expectOk(await swap(USDC, a.wallet.usdc, USDT, theirs, 5n * DOLLAR));
    expect(tokenBalance(a.svm, theirs)).toBe(5n * DOLLAR);
  });

  it('refuses a second recurring limit for the same token (no daily plus monthly)', async () => {
    const other = await generateKeyPairSigner();
    const actions = tradeRoleActions(DEFAULT_TRADE);
    actions.push({
      kind: 'tokenRecurringLimit',
      mint: USDC,
      amount: 1n,
      window: 30n * TEST_WINDOW,
    });
    expectRefused(await addRole(a, other.address, actions), {
      custom: SwigErrorCode.DuplicateTokenLimit,
    });
  });
});
