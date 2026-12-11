// The rent claimer: where Swig sends rent it frees. Without one, the payer of
// the removing transaction gets it, so the device key keeps the rent of the
// roles it removes from itself. With the main wallet set as claimer, it goes
// home, at the price that every removal must then name the claimer.

import { beforeEach, describe, expect, it } from 'vitest';

import { generateKeyPairSigner, type Address } from '@solana/kit';

import {
  getRemoveRoleInstruction,
  getSetRentClaimerInstruction,
  planMoveHome,
  SwigErrorCode,
  type RemoveRoleInput,
} from '../src';
import {
  addRole,
  defaultPayActions,
  defaultTradeActions,
  expectOk,
  expectRefused,
  makeAllowance,
  makeContacts,
  type Allowance,
} from './harness/allowance';
import { COMPUTE } from './harness/beta';
import { expectPlanned, sendPlanned } from './harness/plan';
import { PRIORITY_FEE, send } from './harness/svm';
import { lamportsOf } from './harness/tokens';

const FEE = 5_000n + PRIORITY_FEE;
let a: Allowance;

beforeEach(async () => {
  a = await makeAllowance();
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
  expectOk(
    await addRole(a, a.device.address, await defaultPayActions(await makeContacts(a.svm, 3))),
  );
});

function setClaimer(rentClaimer: Address = a.main.address) {
  const ix = getSetRentClaimerInstruction({
    swig: a.swig.config,
    payer: a.main,
    actingRoleId: 0,
    actingAuthority: a.main,
    rentClaimer,
  });
  return send(a.svm, a.main, [ix]);
}

/** The device removes its own roles (Stop AI from the device). */
function deviceStops(withClaimer: boolean) {
  const removals = [1, 2].map((roleId) => {
    const input: RemoveRoleInput = {
      swig: a.swig.config,
      payer: a.device,
      actingRoleId: roleId,
      actingAuthority: a.device,
      roleId,
      ...(withClaimer ? { rentClaimer: a.main.address } : {}),
    };
    return getRemoveRoleInstruction(input);
  });
  return send(a.svm, a.device, removals);
}

describe('without a rent claimer', () => {
  it('the device keeps the rent of the roles it removes', async () => {
    const [device, config] = [
      lamportsOf(a.svm, a.device.address),
      lamportsOf(a.svm, a.swig.config),
    ];
    expectOk(await deviceStops(false));
    const freed = config - lamportsOf(a.svm, a.swig.config);
    expect(lamportsOf(a.svm, a.device.address)).toBe(device + freed - FEE);
    // Two roles' worth: about 0.0059 SOL to whoever holds the device key.
    expect(freed).toMatchInlineSnapshot(`5892800n`);
  });
});

describe('with the main wallet as rent claimer', () => {
  it('can be set once, by the root, and never changed', async () => {
    expectOk(await setClaimer());
    expectRefused(await setClaimer(), { custom: SwigErrorCode.RentClaimerAlreadySet });
  });

  it('sends the rent home when the device removes its roles, if it names the claimer', async () => {
    expectOk(await setClaimer());
    expectRefused(await deviceStops(false), {
      custom: SwigErrorCode.InvalidRentClaimerDestination,
    });
    const [main, device] = [lamportsOf(a.svm, a.main.address), lamportsOf(a.svm, a.device.address)];
    const config = lamportsOf(a.svm, a.swig.config);
    expectOk(await deviceStops(true));
    const freed = config - lamportsOf(a.svm, a.swig.config);
    expect(lamportsOf(a.svm, a.main.address)).toBe(main + freed);
    expect(lamportsOf(a.svm, a.device.address)).toBe(device - FEE);
  });

  it('still lets the root remove the roles, naming the claimer', async () => {
    expectOk(await setClaimer());
    const removals = [1, 2].map((roleId) =>
      getRemoveRoleInstruction({
        swig: a.swig.config,
        payer: a.main,
        actingRoleId: 0,
        actingAuthority: a.main,
        roleId,
        rentClaimer: a.main.address,
      }),
    );
    expectOk(await send(a.svm, a.main, removals));
  });
});

describe('unwrapping SOL home', () => {
  async function unwrapHome() {
    const home = await planMoveHome({
      config: a.swig.config,
      main: a.main.address,
      tokens: [],
      unwrapSol: true,
      closeTokenAccounts: false,
      walletLamports: lamportsOf(a.svm, a.swig.wallet),
      rentExemptMinimum: a.svm.minimumBalanceForRentExemption(0n),
      computeBudget: COMPUTE,
    });
    return sendPlanned(a.svm, expectPlanned(home), a.main);
  }

  it('works while the main wallet is the rent claimer', async () => {
    expectOk(await setClaimer());
    expectOk(await unwrapHome());
  });

  it('is refused under any other claimer, whose rent it would take', async () => {
    const stranger = await generateKeyPairSigner();
    expectOk(await setClaimer(stranger.address));
    expectRefused(await unwrapHome(), { custom: SwigErrorCode.InvalidRentClaimerDestination });
  });
});
