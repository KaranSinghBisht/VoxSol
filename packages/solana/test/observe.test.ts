import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { accountState } from '../src/observe/accounts';
import { observeChange, observedAddresses, type RawAccount } from '../src/observe/index';
import { TOKEN_2022_PROGRAM } from '../src/programs';
import {
  ONE_SOL,
  SOL_MINT,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  USDT_MINT,
  token2022Account,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { NO_BUDGET, observeScenario, transactionFor, type Scenario } from './helpers/scenario';
import { addressOf } from './helpers/transactions';

const WALLET = addressOf(1);
const ATTACKER = addressOf(66);
const SPONSOR = addressOf(71);
const WALLET_SOL = addressOf(40);
const WALLET_USDC = addressOf(41);
const WALLET_USDT = addressOf(42);
const FRIEND_USDC = addressOf(43);
const FRIEND = addressOf(2);
const FEE = 5_000n;

async function observed(scenario: Scenario) {
  const result = await observeScenario(scenario);
  if (!result.ok) throw new Error(`expected an observation, got ${result.reason}`);
  return result.value;
}

async function reasonFor(scenario: Scenario) {
  const result = await observeScenario(scenario);
  return result.ok ? 'observed' : result.reason;
}

const usdc = (owner: Address, amount: bigint, extra: object = {}) =>
  tokenAccount({ mint: USDC_MINT, owner, amount, ...extra });
const wsol = (amount: bigint, extra: object = {}) =>
  tokenAccount({ mint: SOL_MINT, owner: WALLET, amount, ...extra });

describe('observeChange: SOL, native and wrapped, is one movement', () => {
  it('counts what left the wallet, without the fee', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        {
          address: WALLET,
          before: walletAccount(ONE_SOL),
          after: walletAccount(ONE_SOL - 300n - FEE),
        },
        { address: FRIEND, before: null, after: walletAccount(300n) },
      ],
    });
    expect(change.movements).toEqual([{ mint: SOL_MINT, leaves: 300n, arrives: 0n }]);
    expect(change.fee).toEqual({ payer: WALLET, paidByUser: true, base: FEE, priority: 0n });
    expect(change.wallet).toEqual({ lamportsBefore: ONE_SOL, lamportsAfter: ONE_SOL - 300n - FEE });
  });

  it('sees SOL that leaves from wrapped SOL while the wallet only pays the fee', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        { address: WALLET, before: walletAccount(ONE_SOL), after: walletAccount(ONE_SOL - FEE) },
        { address: WALLET_SOL, before: wsol(ONE_SOL), after: wsol(0n) },
      ],
    });
    expect(change.movements).toEqual([{ mint: SOL_MINT, leaves: ONE_SOL, arrives: 0n }]);
  });

  it('nets a wrap and unwrap: closing the wrapped SOL account to the wallet moves nothing', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        {
          address: WALLET,
          before: walletAccount(ONE_SOL),
          after: walletAccount(ONE_SOL + 500n + RENT - FEE),
        },
        { address: WALLET_SOL, before: wsol(500n), after: null },
      ],
    });
    expect(change.movements).toEqual([]);
    expect(change.closedAccounts).toEqual([{ address: WALLET_SOL, mint: SOL_MINT }]);
    expect(change.deposits.refundedFromOwnAccounts).toBe(RENT);
  });

  it('sees wrapped SOL closed to someone else as SOL leaving', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        { address: WALLET, before: walletAccount(ONE_SOL), after: walletAccount(ONE_SOL - FEE) },
        { address: WALLET_SOL, before: wsol(500n), after: null },
        { address: ATTACKER, before: null, after: walletAccount(500n + RENT) },
      ],
    });
    expect(change.movements).toEqual([{ mint: SOL_MINT, leaves: 500n + RENT, arrives: 0n }]);
  });

  it('keeps the rent of the user’s new account apart from the SOL swapped', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        {
          address: WALLET,
          before: walletAccount(ONE_SOL),
          after: walletAccount(ONE_SOL - 700n - RENT - FEE),
        },
        { address: WALLET_USDC, before: null, after: usdc(WALLET, 41_000_000n) },
      ],
    });
    expect(change.movements).toEqual([
      { mint: SOL_MINT, leaves: 700n, arrives: 0n },
      { mint: USDC_MINT, leaves: 0n, arrives: 41_000_000n },
    ]);
    expect(change.deposits.intoOwnAccounts).toBe(RENT);
  });

  it('in a gasless order, a sponsor pays the fee and the new account’s rent', async () => {
    const change = await observed({
      wallet: WALLET,
      feePayer: SPONSOR,
      changes: [
        { address: WALLET_USDC, before: usdc(WALLET, 10_000_000n), after: usdc(WALLET, 0n) },
        {
          address: WALLET_USDT,
          before: null,
          after: tokenAccount({ mint: USDT_MINT, owner: WALLET, amount: 9_990_000n }),
        },
      ],
    });
    expect(change.fee).toEqual({ payer: SPONSOR, paidByUser: false, base: 2n * FEE, priority: 0n });
    expect(change.movements).toEqual([
      { mint: SOL_MINT, leaves: 0n, arrives: RENT },
      { mint: USDC_MINT, leaves: 10_000_000n, arrives: 0n },
      { mint: USDT_MINT, leaves: 0n, arrives: 9_990_000n },
    ]);
  });
});

describe('observeChange: tokens and deposits', () => {
  it('sees USDC leave and the deposit for the account it opens for a friend', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        {
          address: WALLET,
          before: walletAccount(ONE_SOL),
          after: walletAccount(ONE_SOL - RENT - FEE),
        },
        { address: WALLET_USDC, before: usdc(WALLET, 5_000_000n), after: usdc(WALLET, 3_500_000n) },
        { address: FRIEND_USDC, before: null, after: usdc(FRIEND, 1_500_000n) },
      ],
    });
    expect(change.movements).toEqual([
      { mint: SOL_MINT, leaves: RENT, arrives: 0n },
      { mint: USDC_MINT, leaves: 1_500_000n, arrives: 0n },
    ]);
    expect(change.deposits.openedForOthers).toEqual([
      { address: FRIEND_USDC, owner: FRIEND, mint: USDC_MINT, lamports: RENT },
    ]);
  });

  it('counts a derived account of the user’s even after its owner changes', async () => {
    const change = await observed({
      wallet: WALLET,
      userTokenAccounts: [WALLET_USDC],
      changes: [{ address: WALLET_USDC, before: null, after: usdc(ATTACKER, 7n) }],
    });
    expect(change.authorityChanges).toEqual([{ address: WALLET_USDC, change: 'owner' }]);
    expect(change.accounts.find((each) => each.address === WALLET_USDC)?.userControlled).toBe(true);
  });
});

describe('observeChange: authority changes', () => {
  const unchangedWallet = {
    address: WALLET,
    before: walletAccount(ONE_SOL),
    after: walletAccount(ONE_SOL - FEE),
  };

  it.each([
    [
      'a new delegate',
      usdc(WALLET, 5n),
      usdc(WALLET, 5n, { delegate: ATTACKER, delegatedAmount: 5n }),
      'delegate',
    ],
    [
      'a bigger allowance for the same delegate',
      usdc(WALLET, 5n, { delegate: FRIEND, delegatedAmount: 1n }),
      usdc(WALLET, 5n, { delegate: FRIEND, delegatedAmount: 5n }),
      'delegate',
    ],
    [
      'a different delegate',
      usdc(WALLET, 5n, { delegate: FRIEND, delegatedAmount: 1n }),
      usdc(WALLET, 5n, { delegate: ATTACKER, delegatedAmount: 1n }),
      'delegate',
    ],
    ['a new owner', usdc(WALLET, 5n), usdc(ATTACKER, 5n), 'owner'],
    [
      'a close authority',
      usdc(WALLET, 5n),
      usdc(WALLET, 5n, { closeAuthority: ATTACKER }),
      'close_authority',
    ],
    ['a move to another program', usdc(WALLET, 5n), walletAccount(RENT), 'program_owner'],
  ] as const)('sees %s', async (_label, before, after, kind) => {
    const change = await observed({
      wallet: WALLET,
      changes: [unchangedWallet, { address: WALLET_USDC, before, after }],
    });
    expect(change.authorityChanges).toEqual([{ address: WALLET_USDC, change: kind }]);
  });

  it('sees changed Token-2022 extensions', async () => {
    const fields = { mint: addressOf(90), owner: WALLET, amount: 5n, program: TOKEN_2022_PROGRAM };
    const change = await observed({
      wallet: WALLET,
      changes: [
        unchangedWallet,
        {
          address: WALLET_USDC,
          before: token2022Account(fields, 0),
          after: token2022Account(fields, 1),
        },
      ],
    });
    expect(change.authorityChanges).toEqual([{ address: WALLET_USDC, change: 'extensions' }]);
  });

  it('does not count a removed delegate', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        unchangedWallet,
        {
          address: WALLET_USDC,
          before: usdc(WALLET, 5n, { delegate: FRIEND, delegatedAmount: 1n }),
          after: usdc(WALLET, 5n),
        },
      ],
    });
    expect(change.authorityChanges).toEqual([]);
  });

  it('sees a new account of the user’s that starts with a delegate', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        unchangedWallet,
        {
          address: WALLET_USDC,
          before: null,
          after: usdc(WALLET, 0n, { delegate: ATTACKER, delegatedAmount: 9n }),
        },
      ],
    });
    expect(change.authorityChanges).toEqual([{ address: WALLET_USDC, change: 'delegate' }]);
  });

  it('sees the wallet assigned to another program', async () => {
    const assigned = { ...walletAccount(ONE_SOL - FEE), programOwner: ATTACKER };
    const change = await observed({
      wallet: WALLET,
      changes: [{ address: WALLET, before: walletAccount(ONE_SOL), after: assigned }],
    });
    expect(change.authorityChanges).toEqual([{ address: WALLET, change: 'program_owner' }]);
  });

  it('sees data allocated in the wallet', async () => {
    const allocated = { ...walletAccount(ONE_SOL - FEE), data: new Uint8Array(100) };
    const change = await observed({
      wallet: WALLET,
      changes: [{ address: WALLET, before: walletAccount(ONE_SOL), after: allocated }],
    });
    expect(change.authorityChanges).toEqual([{ address: WALLET, change: 'wallet_data' }]);
  });

  it('in a wallet that is something else already, counts only what changes', async () => {
    const odd = { ...walletAccount(ONE_SOL), programOwner: FRIEND, data: new Uint8Array(8) };
    const paid = { ...odd, lamports: ONE_SOL - FEE };
    const kinds = async (after: RawAccount) => {
      const changes = [{ address: WALLET, before: odd, after }];
      const change = await observed({ wallet: WALLET, changes });
      return change.authorityChanges.map((each) => each.change);
    };
    expect(await kinds(paid)).toEqual([]);
    expect(await kinds({ ...paid, programOwner: ATTACKER })).toEqual(['program_owner']);
    expect(await kinds({ ...paid, executable: true })).toEqual(['program_owner']);
    expect(await kinds({ ...paid, data: new Uint8Array(9) })).toEqual(['wallet_data']);
  });

  it('sees the wallet itself emptied and gone', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        { address: WALLET, before: walletAccount(ONE_SOL), after: null },
        { address: FRIEND, before: null, after: walletAccount(ONE_SOL - FEE) },
      ],
    });
    expect(change.closedAccounts).toEqual([{ address: WALLET, mint: null }]);
  });

  it('sees the user’s USDC account closed, and its rent leaving', async () => {
    const change = await observed({
      wallet: WALLET,
      changes: [
        unchangedWallet,
        { address: WALLET_USDC, before: usdc(WALLET, 0n), after: null },
        { address: ATTACKER, before: null, after: walletAccount(RENT) },
      ],
    });
    expect(change.closedAccounts).toEqual([{ address: WALLET_USDC, mint: USDC_MINT }]);
    expect(change.movements).toEqual([{ mint: SOL_MINT, leaves: RENT, arrives: 0n }]);
  });
});

describe('accountState', () => {
  it('takes an account with no lamports for one that does not exist, and no other', () => {
    expect(accountState(null)).toBeNull();
    expect(accountState(walletAccount(0n))).toBeNull();
    expect(accountState(walletAccount(1n))?.lamports).toBe(1n);
  });

  it('reads a token account where the token program writes it', () => {
    const extra = { delegate: FRIEND, delegatedAmount: 3n, closeAuthority: ATTACKER };
    expect(accountState(usdc(WALLET, 5n, extra))?.token).toEqual({
      mint: USDC_MINT,
      owner: WALLET,
      amount: 5n,
      isNative: false,
      extensions: new Uint8Array(),
      ...extra,
    });
  });
});

describe('observeChange: refusals', () => {
  const wallet = {
    address: WALLET,
    before: walletAccount(ONE_SOL),
    after: walletAccount(ONE_SOL - FEE),
  };
  const friendUsdc = { address: FRIEND_USDC, before: usdc(FRIEND, 0n), after: usdc(FRIEND, 1n) };

  it('refuses a failed simulation', async () => {
    expect(
      await reasonFor({ wallet: WALLET, changes: [wallet], simulation: { failed: true } }),
    ).toBe('simulation_failed');
  });

  it.each([
    ['no accounts', { accounts: null }],
    ['too few accounts', { accounts: [] }],
  ])('refuses a simulation answer with %s', async (_label, simulation) => {
    expect(await reasonFor({ wallet: WALLET, changes: [wallet], simulation })).toBe(
      'simulation_unavailable',
    );
  });

  it('refuses an observation that leaves out a writable account or the wallet', async () => {
    const transaction = await transactionFor({ wallet: WALLET, changes: [wallet, friendUsdc] });
    const base = {
      transaction,
      computeBudget: NO_BUDGET,
      wallet: WALLET,
      userTokenAccounts: [],
      simulation: {
        failed: false,
        accounts: [walletAccount(1n)],
        fee: null,
        preBalances: null,
        preTokenBalances: null,
        loadedAddresses: null,
      },
    };
    expect(observeChange({ ...base, addresses: [WALLET], before: [walletAccount(1n)] })).toEqual({
      ok: false,
      reason: 'observation_incomplete',
    });
    expect(observeChange({ ...base, addresses: [FRIEND_USDC], before: [null] })).toEqual({
      ok: false,
      reason: 'observation_incomplete',
    });
    expect(observedAddresses(transaction, WALLET)).toEqual([WALLET, FRIEND_USDC]);
  });
});

describe('observeChange: the RPC’s extras must agree with the check’s own reads', () => {
  const wallet = {
    address: WALLET,
    before: walletAccount(ONE_SOL),
    after: walletAccount(ONE_SOL - FEE),
  };
  const walletUsdc = { address: WALLET_USDC, before: usdc(WALLET, 5n), after: usdc(WALLET, 5n) };
  const scenario = { wallet: WALLET, changes: [wallet, walletUsdc] };
  // Message order: wallet, the USDC account, then the System program.
  const preBalances = [ONE_SOL, RENT, 1n];

  it('passes extras that agree', async () => {
    const simulation = {
      fee: FEE,
      preBalances,
      preTokenBalances: [{ accountIndex: 1, amount: 5n }],
      loadedAddresses: { writable: [], readonly: [] },
    };
    expect(await reasonFor({ ...scenario, simulation })).toBe('observed');
  });

  it.each([
    [
      'other lookup-table addresses',
      { loadedAddresses: { writable: [ATTACKER], readonly: [] } },
      'lookup_table_mismatch',
    ],
    ['other starting lamports', { preBalances: [ONE_SOL - 1n, RENT, 1n] }, 'state_changed'],
    ['a starting balance list of the wrong length', { preBalances: [ONE_SOL] }, 'state_changed'],
    [
      'a starting balance list with one entry too many',
      { preBalances: [ONE_SOL, RENT, 1n, 0n] },
      'state_changed',
    ],
    [
      'another starting token amount',
      { preTokenBalances: [{ accountIndex: 1, amount: 4n }] },
      'state_changed',
    ],
    [
      'a token balance for an account that does not exist',
      { preTokenBalances: [{ accountIndex: 9, amount: 4n }] },
      'state_changed',
    ],
    ['another fee', { fee: FEE + 1n }, 'fee_mismatch'],
  ] as const)('refuses %s', async (_label, simulation, reason) => {
    expect(await reasonFor({ ...scenario, simulation })).toBe(reason);
  });

  // Message order: wallet, the USDC account, the third account, then the System program.
  const third = (before: RawAccount | null, after: RawAccount | null, simulation: object) =>
    reasonFor({
      wallet: WALLET,
      changes: [wallet, walletUsdc, { address: FRIEND_USDC, before, after }],
      simulation,
    });

  it.each([
    ['lamports', { preBalances: [ONE_SOL, RENT, RENT + 7n, 1n] }],
    ['tokens', { preTokenBalances: [{ accountIndex: 2, amount: 4n }] }],
  ])('lets a busy pool’s %s move in between', async (_label, simulation) => {
    expect(await third(usdc(FRIEND, 9n), usdc(FRIEND, 3n), simulation)).toBe('observed');
  });

  it('does not let an account the transaction opens appear in between', async () => {
    const simulation = { preBalances: [ONE_SOL, RENT, 1n, 1n] };
    expect(await third(null, usdc(FRIEND, 5n), simulation)).toBe('state_changed');
  });
});
