// What if the program the trade role allows (Jupiter's address) turns hostile,
// through a bug, a malicious route or an upgrade? The trade role lends it the
// Swig wallet's signature. Here the stand-in at Jupiter's address uses that
// signature to call the system and token programs directly, and Swig's
// checks after the call decide. Each refusal names the program that failed.

import {
  createNoopSigner,
  generateKeyPairSigner,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import { getAssignInstruction, getTransferSolInstruction } from '@solana-program/system';
import {
  AuthorityType,
  getApproveInstruction,
  getCloseAccountInstruction,
  getSetAuthorityInstruction,
  getTransferInstruction,
} from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import { getSignInstruction, JUPITER_PROGRAM_ADDRESS, SwigErrorCode } from '../src';
import {
  addRole,
  defaultTradeActions,
  DOLLAR,
  expectOk,
  expectRefused,
  makeAllowance,
  SOL,
  type Allowance,
} from './harness/allowance';
import { throughStandin } from './harness/standin';
import { send } from './harness/svm';
import {
  fundAta,
  lamportsOf,
  OTHER,
  setTokenAccount,
  tokenBalance,
  USDC,
  WSOL,
} from './harness/tokens';

let a: Allowance;
let thief: KeyPairSigner;
let wallet: ReturnType<typeof createNoopSigner>;

beforeEach(async () => {
  a = await makeAllowance();
  thief = await generateKeyPairSigner();
  wallet = createNoopSigner(a.swig.wallet);
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
});

/** The device signs, through the trade role, for the stand-in to run `target`. */
function viaTradeRole(target: Instruction) {
  const sign = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId: 1,
    authority: a.device,
    inner: [throughStandin(target)],
  });
  return send(a.svm, a.device, [sign]);
}

async function thiefAccount(mint: Address): Promise<Address> {
  return fundAta(a.svm, thief.address, mint, 0n);
}

describe('a hostile program at Jupiter’s address, given the wallet’s signature', () => {
  it('cannot move SOL out of the wallet: the role has no SOL limit', async () => {
    const before = lamportsOf(a.svm, a.swig.wallet);
    const steal = getTransferSolInstruction({
      source: wallet,
      destination: thief.address,
      amount: SOL / 100n,
    });
    expectRefused(await viaTradeRole(steal), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
    expect(lamportsOf(a.svm, a.swig.wallet)).toBe(before);
  });

  it('cannot take the wallet address itself (System Assign)', async () => {
    const take = getAssignInstruction({ account: wallet, programAddress: JUPITER_PROGRAM_ADDRESS });
    expectRefused(await viaTradeRole(take), {
      custom: SwigErrorCode.WalletAddressInvariantViolation,
    });
  });

  it('cannot approve a delegate on a token account', async () => {
    const approve = getApproveInstruction({
      source: a.wallet.usdc,
      delegate: thief.address,
      owner: wallet,
      amount: 50n * DOLLAR,
    });
    expectRefused(await viaTradeRole(approve), {
      custom: SwigErrorCode.AccountDataModifiedUnexpectedly,
    });
  });

  it('cannot change a token account’s owner', async () => {
    const takeOver = getSetAuthorityInstruction({
      owned: a.wallet.usdc,
      owner: wallet,
      authorityType: AuthorityType.AccountOwner,
      newAuthority: thief.address,
    });
    expectRefused(await viaTradeRole(takeOver), {
      custom: SwigErrorCode.AccountDataModifiedUnexpectedly,
    });
  });

  it('cannot close a token account, empty or holding wrapped SOL', async () => {
    const empty = (await generateKeyPairSigner()).address;
    setTokenAccount(a.svm, empty, USDC, a.swig.wallet, 0n);
    for (const account of [empty, a.wallet.wsol]) {
      const close = getCloseAccountInstruction({
        account,
        destination: thief.address,
        owner: wallet,
      });
      expectRefused(await viaTradeRole(close), {
        custom: SwigErrorCode.PermissionDeniedMissingPermission,
      });
    }
    expect(tokenBalance(a.svm, a.wallet.wsol)).toBe(SOL);
  });

  it('cannot move a token the role has no limit for', async () => {
    const steal = getTransferInstruction({
      source: a.wallet.other,
      destination: await thiefAccount(OTHER),
      authority: wallet,
      amount: 1n,
    });
    expectRefused(await viaTradeRole(steal), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });

  it('can move a capped token anywhere, but only up to its cap', async () => {
    const to = await thiefAccount(USDC);
    const steal = (amount: bigint) =>
      getTransferInstruction({ source: a.wallet.usdc, destination: to, authority: wallet, amount });
    expectOk(await viaTradeRole(steal(10n * DOLLAR)));
    expectRefused(await viaTradeRole(steal(1n)), { builtin: 'InsufficientFunds' });
    expect(tokenBalance(a.svm, to)).toBe(10n * DOLLAR);
    // Wrapped SOL the same way, to its own cap.
    const sol = await thiefAccount(WSOL);
    const stealSol = getTransferInstruction({
      source: a.wallet.wsol,
      destination: sol,
      authority: wallet,
      amount: SOL / 10n,
    });
    expectOk(await viaTradeRole(stealSol));
  });
});
