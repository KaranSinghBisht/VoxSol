// What the device key must not be able to do, even though it holds both AI
// roles: change roles, raise a cap, pay itself, close the wallet or act as
// the root. Each attempt is refused by the program.

import {
  AccountRole,
  createNoopSigner,
  generateKeyPairSigner,
  type Instruction,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import { getTransferInstruction } from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSwigState,
  getAddRoleInstruction,
  getRemoveRoleInstruction,
  getSetRentClaimerInstruction,
  getSignInstruction,
  getUpdateRoleInstruction,
  SwigErrorCode,
} from '../src';
import {
  addRole,
  defaultPayActions,
  defaultTradeActions,
  DOLLAR,
  expectOk,
  expectRefused,
  makeAllowance,
  makeContacts,
  SOL,
  type Allowance,
} from './harness/allowance';
import { addAuthorizationLock, closeSwig, closeTokenAccount } from './harness/raw';
import { accountData, send } from './harness/svm';
import { fundAta, lamportsOf, USDC } from './harness/tokens';

let a: Allowance;

beforeEach(async () => {
  a = await makeAllowance();
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
  expectOk(
    await addRole(a, a.device.address, await defaultPayActions(await makeContacts(a.svm, 3))),
  );
});

const asDevice = (actingRoleId: number) => ({
  swig: a.swig.config,
  payer: a.device,
  actingRoleId,
  actingAuthority: a.device,
});

function deviceSigns(roleId: number, inner: Instruction[]) {
  const ix = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId,
    authority: a.device,
    inner,
  });
  return send(a.svm, a.device, [ix]);
}

describe('the device key cannot', () => {
  it('add a role, not even one for itself', async () => {
    const ix = getAddRoleInstruction({
      ...asDevice(1),
      authority: a.device.address,
      actions: [{ kind: 'all' }],
    });
    expectRefused(await send(a.svm, a.device, [ix]), {
      custom: SwigErrorCode.PermissionDeniedToManageAuthority,
    });
  });

  it('raise its own cap', async () => {
    const ix = getUpdateRoleInstruction({
      ...asDevice(1),
      roleId: 1,
      actions: [{ kind: 'programAll' }, { kind: 'tokenLimit', mint: USDC, amount: 1n << 60n }],
    });
    expectRefused(await send(a.svm, a.device, [ix]), {
      custom: SwigErrorCode.PermissionDeniedToManageAuthority,
    });
  });

  it('remove a role it does not hold, once Swig has checked who it is', async () => {
    // Role 3 belongs to some other key. The device is authenticated as role
    // 1 first, then refused for lacking ManageAuthority.
    const other = await generateKeyPairSigner();
    expectOk(await addRole(a, other.address, [{ kind: 'program', programId: USDC }]));
    for (const roleId of [2, 3]) {
      expectRefused(
        await send(a.svm, a.device, [getRemoveRoleInstruction({ ...asDevice(1), roleId })]),
        { custom: SwigErrorCode.PermissionDeniedToManageAuthority },
      );
    }
  });

  it("remove the root's role: nobody can, the root included", async () => {
    // This check runs before Swig authenticates anyone, so it says nothing
    // about the device's permissions; the root gets the same refusal.
    const root = { swig: a.swig.config, payer: a.main, actingRoleId: 0, actingAuthority: a.main };
    for (const [signer, acting] of [
      [a.device, asDevice(1)],
      [a.main, root],
    ] as const) {
      expectRefused(
        await send(a.svm, signer, [getRemoveRoleInstruction({ ...acting, roleId: 0 })]),
        { custom: SwigErrorCode.PermissionDeniedCannotRemoveRootAuthority },
      );
    }
  });

  it('withdraw to itself, in SOL or in tokens', async () => {
    const sol = getTransferSolInstruction({
      // Swig signs for its wallet address; Kit's client wants a signer object.
      source: createNoopSigner(a.swig.wallet),
      destination: a.device.address,
      amount: SOL / 100n,
    });
    expectRefused(await deviceSigns(1, [sol]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
    const mine = await fundAta(a.svm, a.device.address, USDC, 0n);
    const usdc = getTransferInstruction({
      source: a.wallet.usdc,
      destination: mine,
      authority: a.swig.wallet,
      amount: DOLLAR,
    });
    for (const roleId of [1, 2]) {
      expectRefused(await deviceSigns(roleId, [usdc]), {
        custom: SwigErrorCode.PermissionDeniedMissingPermission,
      });
    }
  });

  it('close the wallet, close a token account, lock funds or name a rent claimer', async () => {
    for (const roleId of [1, 2]) {
      const t = { config: a.swig.config, wallet: a.swig.wallet, roleId, signer: a.device.address };
      const setClaimer = getSetRentClaimerInstruction({
        swig: a.swig.config,
        payer: a.device,
        actingRoleId: roleId,
        actingAuthority: a.device,
        rentClaimer: a.device.address,
      });
      const attempts = [
        closeSwig(t),
        closeTokenAccount(t, a.wallet.other),
        addAuthorizationLock(t, a.wallet.usdc, USDC, DOLLAR, a.svm.getClock().slot + 1_000n),
        setClaimer,
      ];
      for (const attempt of attempts) {
        expectRefused(await send(a.svm, a.device, [attempt]), {
          custom: SwigErrorCode.PermissionDeniedMissingPermission,
        });
      }
    }
  });

  it('sign as the root, with its own key or with none', async () => {
    const pay = getTransferInstruction({
      source: a.wallet.usdc,
      destination: a.wallet.usdt,
      authority: a.swig.wallet,
      amount: 1n,
    });
    expectRefused(await deviceSigns(0, [pay]), { custom: SwigErrorCode.PermissionDenied });
    const borrowed = getSignInstruction({
      swig: a.swig.config,
      wallet: a.swig.wallet,
      roleId: 0,
      authority: a.device,
      inner: [pay],
    });
    const accounts = [...(borrowed.accounts ?? [])];
    accounts[2] = { address: a.main.address, role: AccountRole.READONLY };
    const unsigned = await send(a.svm, a.device, [{ ...borrowed, accounts }]);
    expectRefused(unsigned, { custom: SwigErrorCode.PermissionDenied });
  });

  it('but it can remove its own roles: Stop AI needs no passkey', async () => {
    const before = lamportsOf(a.svm, a.device.address);
    const stop = [1, 2].map((roleId) => getRemoveRoleInstruction({ ...asDevice(roleId), roleId }));
    expectOk(await send(a.svm, a.device, stop));
    // With no rent claimer set, the payer (here the device) gets the freed rent.
    expect(lamportsOf(a.svm, a.device.address)).toBeGreaterThan(before);
    const state = decodeSwigState(accountData(a.svm, a.swig.config));
    expect(state.roles.map((r) => r.id)).toEqual([0]);
  });
});
