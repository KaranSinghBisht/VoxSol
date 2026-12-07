// Stop AI (the root removes both roles in one transaction) and Move AI funds
// home (the root moves every SOL and token back to the main wallet and
// unwraps SOL in one transaction).

import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferInstruction,
} from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSwigState,
  getRemoveRoleInstruction,
  getSignInstruction,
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
import { ata, lamportsOf, OTHER, tokenBalance, USDC, USDT } from './harness/tokens';

let a: Allowance;
let contacts: Contact[];

beforeEach(async () => {
  a = await makeAllowance();
  contacts = await makeContacts(a.svm, 3);
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
  expectOk(await addRole(a, a.device.address, await defaultPayActions(contacts)));
});

function stopInstructions(): Instruction[] {
  return [1, 2].map((roleId) =>
    getRemoveRoleInstruction({
      swig: a.swig.config,
      payer: a.main,
      actingRoleId: 0,
      actingAuthority: a.main,
      roleId,
    }),
  );
}

async function homeInstructions(): Promise<Instruction[]> {
  const wallet = createNoopSigner(a.swig.wallet);
  const main = a.main.address;
  const moves: Instruction[] = [];
  const creates: Instruction[] = [];
  for (const [mint, from] of [
    [USDC, a.wallet.usdc],
    [USDT, a.wallet.usdt],
    [OTHER, a.wallet.other],
  ] as const) {
    const to = await ata(main, mint);
    creates.push(
      getCreateAssociatedTokenIdempotentInstruction({ payer: a.main, ata: to, owner: main, mint }),
    );
    const amount = tokenBalance(a.svm, from);
    moves.push(
      getTransferInstruction({ source: from, destination: to, authority: wallet, amount }),
    );
  }
  // Closing the wrapped-SOL account unwraps it: its lamports go to the main wallet.
  moves.push(
    getCloseAccountInstruction({ account: a.wallet.wsol, destination: main, owner: wallet }),
  );
  const keep = a.svm.minimumBalanceForRentExemption(0n);
  const sol = lamportsOf(a.svm, a.swig.wallet) - keep;
  moves.push(getTransferSolInstruction({ source: wallet, destination: main, amount: sol }));
  const sign = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId: 0,
    authority: a.main,
    inner: moves,
  });
  return [...creates, sign];
}

function tradeAsDevice() {
  const pay = getTransferInstruction({
    source: a.wallet.usdc,
    destination: contacts[0]?.usdc as Address,
    authority: a.swig.wallet,
    amount: DOLLAR,
  });
  return [1, 2].map((roleId) =>
    getSignInstruction({
      swig: a.swig.config,
      wallet: a.swig.wallet,
      roleId,
      authority: a.device,
      inner: [pay],
    }),
  );
}

describe('Stop AI', () => {
  it('removes both roles in one root transaction; then the device can do nothing', async () => {
    const stopped = await send(a.svm, a.main, stopInstructions());
    expectOk(stopped);
    const state = decodeSwigState(accountData(a.svm, a.swig.config));
    expect(state.roles.map((r) => r.id)).toEqual([0]);
    for (const attempt of tradeAsDevice()) {
      expectRefused(await send(a.svm, a.device, [attempt]), {
        custom: SwigErrorCode.InvalidAuthorityNotFoundByRoleId,
      });
    }
    expect([stopped.size, stopped.accounts]).toMatchInlineSnapshot(`
      [
        332,
        5,
      ]
    `);
  });
});

describe('Move AI funds home', () => {
  it('moves every token and the SOL back, unwrapping SOL, in one transaction', async () => {
    const before = lamportsOf(a.svm, a.main.address);
    const home = await send(a.svm, a.main, await homeInstructions());
    expectOk(home);
    for (const mint of [USDC, USDT, OTHER]) {
      expect(tokenBalance(a.svm, await ata(a.main.address, mint))).toBeGreaterThan(0n);
    }
    expect(a.svm.getAccount(a.wallet.wsol).exists).toBe(false);
    expect(lamportsOf(a.svm, a.swig.wallet)).toBe(a.svm.minimumBalanceForRentExemption(0n));
    // One SOL unwrapped plus the 0.1 SOL float, less three accounts' rent and the fee.
    const gained = lamportsOf(a.svm, a.main.address) - before;
    expect(gained).toBeGreaterThan(SOL);
    expect([home.size, home.accounts]).toMatchInlineSnapshot(`
      [
        832,
        18,
      ]
    `);
    // Varies with the random keys (address derivation in the ATA program).
    expect(home.computeUnits).toBeLessThan(100_000n);
  });

  it('fits with Stop AI in the same transaction', async () => {
    const both = await send(a.svm, a.main, [...stopInstructions(), ...(await homeInstructions())]);
    expect([both.ok, both.size, both.accounts]).toMatchInlineSnapshot(`
      [
        true,
        880,
        18,
      ]
    `);
  });
});
