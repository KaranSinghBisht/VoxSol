// Creating the allowance: one transaction the main wallet signs and pays for,
// making the Swig, its token accounts and funding them, plus the device key's
// fee float; then the two AI roles, whose size depends on how many tokens and
// contacts they cover. Every size includes the two compute-budget
// instructions a real send carries.

import {
  generateKeyPairSigner,
  lamports,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
  getTransferInstruction,
} from '@solana-program/token';
import type { LiteSVM } from 'litesvm';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSwigState,
  getAddRoleInstruction,
  getCreateSwigInstruction,
  payRoleActions,
  tradeRoleActions,
  type SwigAccounts,
  type SwigAction,
} from '../src';
import {
  DEFAULT_TRADE,
  DOLLAR,
  expectOk,
  makeContacts,
  randomId,
  SOL,
  TEST_WINDOW,
  type Contact,
} from './harness/allowance';
import { accountData, createSvm, PRIORITY_FEE, send } from './harness/svm';
import {
  ata,
  fundAta,
  lamportsOf,
  setAllMints,
  tokenBalance,
  USDC,
  USDT,
  WSOL,
} from './harness/tokens';

let svm: LiteSVM;
let main: KeyPairSigner;
let device: KeyPairSigner;

beforeEach(async () => {
  svm = createSvm();
  setAllMints(svm);
  main = await generateKeyPairSigner();
  device = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, 50n * DOLLAR);
});

async function setupInstructions(): Promise<[SwigAccounts, Instruction[]]> {
  const created = await getCreateSwigInstruction({
    payer: main,
    id: randomId(),
    root: main.address,
  });
  const owner = created.accounts.wallet;
  const [wsol, usdc] = [await ata(owner, WSOL), await ata(owner, USDC)];
  const makeAta = async (mint: Address) =>
    getCreateAssociatedTokenIdempotentInstruction({
      payer: main,
      ata: await ata(owner, mint),
      owner,
      mint,
    });
  return [
    created.accounts,
    [
      created.instruction,
      await makeAta(WSOL),
      await makeAta(USDC),
      await makeAta(USDT),
      getTransferSolInstruction({ source: main, destination: wsol, amount: SOL / 10n }),
      getSyncNativeInstruction({ account: wsol }),
      getTransferInstruction({
        source: await ata(main.address, USDC),
        destination: usdc,
        authority: main,
        amount: 20n * DOLLAR,
      }),
      getTransferSolInstruction({ source: main, destination: device.address, amount: SOL / 100n }),
    ],
  ];
}

function addRole(swig: SwigAccounts, actions: readonly SwigAction[]): Instruction {
  return getAddRoleInstruction({
    swig: swig.config,
    payer: main,
    actingRoleId: 0,
    actingAuthority: main,
    authority: device.address,
    actions,
  });
}

function trade(tokens: number): SwigAction[] {
  return tradeRoleActions({ ...DEFAULT_TRADE, caps: DEFAULT_TRADE.caps.slice(0, tokens) });
}

/** `entries` contact-token pairs: USDC to each contact first, then USDT. */
function pay(contacts: readonly Contact[], entries: number): SwigAction[] {
  const pairs = [USDC, USDT].flatMap((mint) =>
    contacts.map((c) => ({
      owner: c.owner.address,
      mint,
      tokenAccount: mint === USDC ? c.usdc : c.usdt,
      perWindow: 5n * DOLLAR,
    })),
  );
  return payRoleActions({ windowSlots: TEST_WINDOW, recipients: pairs.slice(0, entries) });
}

async function measure(instructions: Instruction[]): Promise<number | 'too large'> {
  const outcome = await send(svm, main, instructions);
  if (!outcome.ok && outcome.builtin === 'TooLarge') {
    return 'too large';
  }
  expectOk(outcome);
  return outcome.size;
}

describe('creating the allowance', () => {
  it('fits Swig, three token accounts and the funding in one main-wallet transaction', async () => {
    const before = lamportsOf(svm, main.address);
    const [swig, instructions] = await setupInstructions();
    const outcome = await send(svm, main, instructions);
    expectOk(outcome);
    const owner = swig.wallet;
    expect(tokenBalance(svm, await ata(owner, USDC))).toBe(20n * DOLLAR);
    expect(tokenBalance(svm, await ata(owner, WSOL))).toBe(SOL / 10n);
    const rent = {
      config: lamportsOf(svm, swig.config),
      wallet: lamportsOf(svm, owner),
      tokenAccounts: 3n * lamportsOf(svm, await ata(owner, USDT)),
    };
    const spent = before - lamportsOf(svm, main.address);
    const funded = SOL / 10n + SOL / 100n;
    const fee = 5_000n + PRIORITY_FEE;
    expect(spent - funded).toBe(rent.config + rent.wallet + rent.tokenAccounts + fee);
    expect({ size: outcome.size, accounts: outcome.accounts, rent }).toMatchInlineSnapshot(`
      {
        "accounts": 17,
        "rent": {
          "config": 1178560n,
          "tokenAccounts": 4465320n,
          "wallet": 650240n,
        },
        "size": 840,
      }
    `);
  });

  it('adds the roles in one or two more transactions, depending on their size', async () => {
    const contacts = await makeContacts(svm, 3);
    const [swig, instructions] = await setupInstructions();
    expectOk(await send(svm, main, instructions));
    const table: Record<string, number | 'too large'> = {};
    for (const tokens of [1, 2, 3]) {
      table[`trade ${String(tokens)} token(s)`] = await measure([addRole(swig, trade(tokens))]);
    }
    for (const entries of [1, 2, 3, 6]) {
      table[`pay ${String(entries)} entr(ies)`] = await measure([
        addRole(swig, pay(contacts, entries)),
      ]);
    }
    for (const [tokens, entries] of [
      [1, 1],
      [2, 2],
      [3, 1],
      [3, 2],
      [3, 3],
      [3, 4],
      [3, 6],
      [2, 4],
      [2, 5],
      [1, 6],
    ] as const) {
      const both = [addRole(swig, trade(tokens)), addRole(swig, pay(contacts, entries))];
      table[`both: trade ${String(tokens)}, pay ${String(entries)}`] = await measure(both);
    }
    expect(table).toMatchInlineSnapshot(`
      {
        "both: trade 1, pay 1": 702,
        "both: trade 1, pay 6": 1222,
        "both: trade 2, pay 2": 926,
        "both: trade 2, pay 4": 1134,
        "both: trade 2, pay 5": "too large",
        "both: trade 3, pay 1": 942,
        "both: trade 3, pay 2": 1046,
        "both: trade 3, pay 3": 1150,
        "both: trade 3, pay 4": "too large",
        "both: trade 3, pay 6": "too large",
        "pay 1 entr(ies)": 485,
        "pay 2 entr(ies)": 589,
        "pay 3 entr(ies)": 693,
        "pay 6 entr(ies)": 1005,
        "trade 1 token(s)": 501,
        "trade 2 token(s)": 621,
        "trade 3 token(s)": 741,
      }
    `);
    const state = decodeSwigState(accountData(svm, swig.config));
    expect(state.roles.every((r) => r.id === 0 || r.authority === device.address)).toBe(true);
  });

  it('fits small roles into the setup transaction itself', async () => {
    const contacts = await makeContacts(svm, 3);
    const table: Record<string, number | 'too large'> = {};
    const combos = [
      ['trade 1', 1, 0],
      ['trade 2', 2, 0],
      ['pay 1', 0, 1],
      ['pay 2', 0, 2],
      ['trade 1, pay 1', 1, 1],
    ] as const;
    for (const [name, tokens, entries] of combos) {
      await fundAta(svm, main.address, USDC, 50n * DOLLAR);
      const [swig, instructions] = await setupInstructions();
      const roles = [
        ...(tokens > 0 ? [addRole(swig, trade(tokens))] : []),
        ...(entries > 0 ? [addRole(swig, pay(contacts, entries))] : []),
      ];
      table[`setup + ${name}`] = await measure([...instructions, ...roles]);
    }
    expect(table).toMatchInlineSnapshot(`
      {
        "setup + pay 1": 1041,
        "setup + pay 2": 1145,
        "setup + trade 1": 1057,
        "setup + trade 1, pay 1": "too large",
        "setup + trade 2": 1177,
      }
    `);
  });
});
