// Turning the allowance on on a new device must take the AI roles away from
// the old one in the same transaction. Two ways, both run here: the plan's
// (remove the old roles, add new ones) and Swig's ReplaceAuthorityV1 (swap
// the key on the existing roles).

import { generateKeyPairSigner, lamports, type KeyPairSigner } from '@solana/kit';
import { getTransferInstruction } from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSwigState,
  getAddRoleInstruction,
  getRemoveRoleInstruction,
  getReplaceRoleKeyInstruction,
  getSignInstruction,
  rolesOf,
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
  type Contact,
} from './harness/allowance';
import { accountData, send } from './harness/svm';
import { tokenBalance } from './harness/tokens';

let a: Allowance;
let contacts: Contact[];
let next: KeyPairSigner;

beforeEach(async () => {
  a = await makeAllowance();
  contacts = await makeContacts(a.svm, 3);
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
  expectOk(await addRole(a, a.device.address, await defaultPayActions(contacts)));
  next = await generateKeyPairSigner();
  a.svm.airdrop(next.address, lamports(SOL / 100n));
});

function payAs(key: KeyPairSigner, roleId: number, amount = DOLLAR) {
  const contact = contacts[0];
  if (contact === undefined) {
    throw new Error('No contact');
  }
  const pay = getTransferInstruction({
    source: a.wallet.usdc,
    destination: contact.usdc,
    authority: a.swig.wallet,
    amount,
  });
  const ix = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId,
    authority: key,
    inner: [pay],
  });
  return send(a.svm, key, [ix]);
}

const root = () => ({
  swig: a.swig.config,
  payer: a.main,
  actingRoleId: 0,
  actingAuthority: a.main,
});

describe('replacing the device', () => {
  it('the plan: remove both old roles and add the new trade role in one transaction', async () => {
    expectOk(await payAs(a.device, 2, 4n * DOLLAR));
    const swap = await send(a.svm, a.main, [
      getRemoveRoleInstruction({ ...root(), roleId: 1 }),
      getRemoveRoleInstruction({ ...root(), roleId: 2 }),
      getAddRoleInstruction({ ...root(), authority: next.address, actions: defaultTradeActions() }),
    ]);
    expectOk(swap);
    const payRole = getAddRoleInstruction({
      ...root(),
      authority: next.address,
      actions: await defaultPayActions(contacts),
    });
    expectOk(await send(a.svm, a.main, [payRole]));
    for (const roleId of [1, 2]) {
      expectRefused(await payAs(a.device, roleId), {
        custom: SwigErrorCode.InvalidAuthorityNotFoundByRoleId,
      });
    }
    // New ids (3 and 4), and fresh counters: the 4 dollars already sent today
    // are forgotten, so the app must read role ids from the chain.
    const state = decodeSwigState(accountData(a.svm, a.swig.config));
    expect(state.roles.map((r) => [r.id, r.authority])).toEqual([
      [0, a.main.address],
      [3, next.address],
      [4, next.address],
    ]);
    expectOk(await payAs(next, 4, 5n * DOLLAR));
    expect(swap.size).toMatchInlineSnapshot(`789`);
  });

  it('ReplaceAuthorityV1: swaps the key on both roles, keeping ids and counters', async () => {
    expectOk(await payAs(a.device, 2, 4n * DOLLAR));
    const swap = await send(a.svm, a.main, [
      getReplaceRoleKeyInstruction({ ...root(), roleId: 1, authority: next.address }),
      getReplaceRoleKeyInstruction({ ...root(), roleId: 2, authority: next.address }),
    ]);
    expectOk(swap);
    const state = decodeSwigState(accountData(a.svm, a.swig.config));
    expect(rolesOf(state, a.device.address)).toEqual([]);
    expect(rolesOf(state, next.address).map((r) => r.id)).toEqual([1, 2]);
    for (const roleId of [1, 2]) {
      expectRefused(await payAs(a.device, roleId), { custom: SwigErrorCode.PermissionDenied });
    }
    // Same contact, same window: only 1 dollar of its 5 is left.
    expectRefused(await payAs(next, 2, 2n * DOLLAR), {
      custom: SwigErrorCode.PermissionDeniedRecurringTokenDestinationLimitExceeded,
    });
    expectOk(await payAs(next, 2, DOLLAR));
    expect(tokenBalance(a.svm, contacts[0]?.usdc ?? a.wallet.usdc)).toBe(5n * DOLLAR);
    expect(swap.size).toMatchInlineSnapshot(`360`);
  });

  it('the device key cannot rotate itself to a key of its choosing', async () => {
    const ix = getReplaceRoleKeyInstruction({
      swig: a.swig.config,
      actingRoleId: 1,
      actingAuthority: a.device,
      roleId: 1,
      authority: next.address,
    });
    expectRefused(await send(a.svm, a.device, [ix]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });
});
