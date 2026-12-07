import { findAssociatedTokenPda } from '@solana-program/token';
import { getBase64Decoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import {
  associatedTokenAddress,
  createObservationRpc,
  observeTransaction,
  parseTokenAccount,
  simulationAnswer,
  userTokenAccountsOf,
  type ObservationRpc,
} from '../src/observe/index';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../src/programs';
import {
  SOL_MINT,
  USDC_MINT,
  USDT_MINT,
  tokenAccount,
  tokenData,
  walletAccount,
} from './helpers/accounts';
import { NO_BUDGET, transactionFor } from './helpers/scenario';
import { addressOf } from './helpers/transactions';

const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const base64 = (bytes: Uint8Array) => getBase64Decoder().decode(bytes);

/** A Kit-shaped account from an RPC, base64 data. */
function rpcAccount(lamports: bigint, data: Uint8Array, owner: string = TOKEN_PROGRAM) {
  return {
    data: [base64(data), 'base64'],
    executable: false,
    lamports,
    owner,
    rentEpoch: 0n,
    space: BigInt(data.length),
  };
}

/** A fake Kit RPC that records each call's parameters and answers with `answers`. */
function fakeKitRpc(answers: { accounts?: unknown; simulation?: unknown }) {
  const calls: { method: string; params: unknown[] }[] = [];
  const method =
    (name: string, answer: unknown) =>
    (...params: unknown[]) => {
      calls.push({ method: name, params });
      return { send: () => Promise.resolve(answer) };
    };
  const rpc = {
    getMultipleAccounts: method('getMultipleAccounts', answers.accounts),
    simulateTransaction: method('simulateTransaction', answers.simulation),
  } as unknown as Parameters<typeof createObservationRpc>[0];
  return { rpc, calls };
}

describe('createObservationRpc', () => {
  it('reads accounts with getMultipleAccounts, base64, at confirmed', async () => {
    const usdc = tokenData({ mint: USDC_MINT, owner: WALLET, amount: 5n });
    const { rpc, calls } = fakeKitRpc({
      accounts: { context: { slot: 42n }, value: [rpcAccount(9n, usdc), null] },
    });
    const snapshot = await createObservationRpc(rpc).getAccounts([WALLET, FRIEND]);
    expect(calls).toEqual([
      {
        method: 'getMultipleAccounts',
        params: [[WALLET, FRIEND], { commitment: 'confirmed', encoding: 'base64' }],
      },
    ]);
    expect(snapshot.slot).toBe(42n);
    expect(snapshot.accounts[0]).toEqual({
      lamports: 9n,
      programOwner: TOKEN_PROGRAM,
      executable: false,
      data: usdc,
    });
    expect(snapshot.accounts[1]).toBeNull();
  });

  it('simulates the exact bytes, unsigned, with the accounts’ post-state', async () => {
    const { rpc, calls } = fakeKitRpc({
      simulation: {
        context: { slot: 43n },
        value: { err: null, accounts: [null], logs: ['secret'] },
      },
    });
    const answer = await createObservationRpc(rpc).simulate('AAAA', [WALLET], 42n);
    expect(calls).toEqual([
      {
        method: 'simulateTransaction',
        params: [
          'AAAA',
          {
            encoding: 'base64',
            commitment: 'confirmed',
            sigVerify: false,
            replaceRecentBlockhash: false,
            minContextSlot: 42n,
            accounts: { addresses: [WALLET], encoding: 'base64' },
          },
        ],
      },
    ]);
    expect(answer).toEqual({
      failed: false,
      accounts: [null],
      fee: null,
      preBalances: null,
      preTokenBalances: null,
      loadedAddresses: null,
    });
  });

  it('rejects a malformed answer instead of reading it', async () => {
    const { rpc } = fakeKitRpc({
      accounts: {
        context: { slot: 42n },
        value: [{ data: ['AAAA', 'base58'], executable: false, lamports: 1n, owner: WALLET }],
      },
    });
    await expect(createObservationRpc(rpc).getAccounts([WALLET])).rejects.toThrow();
  });
});

describe('simulationAnswer', () => {
  it('keeps the extras newer RPC nodes return, and drops the error text', () => {
    const answer = simulationAnswer({
      value: {
        err: { InstructionError: [0, 'Custom'] },
        accounts: null,
        fee: 5_000n,
        preBalances: [1n, 2n],
        preTokenBalances: [
          { accountIndex: 1, mint: USDC_MINT, uiTokenAmount: { amount: '15', decimals: 6 } },
        ],
        loadedAddresses: { writable: [FRIEND], readonly: [] },
      },
    });
    expect(answer).toEqual({
      failed: true,
      accounts: null,
      fee: 5_000n,
      preBalances: [1n, 2n],
      preTokenBalances: [{ accountIndex: 1, amount: 15n }],
      loadedAddresses: { writable: [FRIEND], readonly: [] },
    });
  });

  it.each([
    [
      'a token amount that is not a whole number',
      { preTokenBalances: [{ accountIndex: 0, uiTokenAmount: { amount: '1.5' } }] },
    ],
    [
      'a loaded address that is not an address',
      { loadedAddresses: { writable: ['nope'], readonly: [] } },
    ],
    [
      'negative lamports',
      { accounts: [{ data: ['', 'base64'], executable: false, lamports: -1n, owner: WALLET }] },
    ],
  ])('throws on %s', (_label, value) => {
    expect(() => simulationAnswer({ value: { err: null, accounts: null, ...value } })).toThrow();
  });
});

describe('observeTransaction', () => {
  const request = async () => ({
    transaction: await transactionFor({ wallet: WALLET, changes: [] }),
    computeBudget: NO_BUDGET,
    wallet: WALLET,
    userTokenAccounts: [],
  });
  const failing = (where: 'accounts' | 'simulate'): ObservationRpc => ({
    getAccounts: () =>
      where === 'accounts'
        ? Promise.reject(new Error('rpc text'))
        : Promise.resolve({ slot: 1n, accounts: [walletAccount(1n)] }),
    simulate: () => Promise.reject(new Error('rpc text')),
  });

  it.each(['accounts', 'simulate'] as const)(
    'turns a failing %s call into a fixed code',
    async (where) => {
      expect(await observeTransaction(await request(), failing(where))).toEqual({
        ok: false,
        reason: 'simulation_unavailable',
      });
    },
  );

  it('refuses a snapshot with the wrong number of accounts', async () => {
    const rpc: ObservationRpc = {
      getAccounts: () => Promise.resolve({ slot: 1n, accounts: [] }),
      simulate: () => Promise.reject(new Error('not reached')),
    };
    expect(await observeTransaction(await request(), rpc)).toEqual({
      ok: false,
      reason: 'simulation_unavailable',
    });
  });

  it('simulates at or after the slot it read the accounts at', async () => {
    const slots: bigint[] = [];
    const rpc: ObservationRpc = {
      getAccounts: () => Promise.resolve({ slot: 77n, accounts: [walletAccount(1n)] }),
      simulate: (_wire, _addresses, slot) => {
        slots.push(slot);
        return Promise.resolve({
          failed: true,
          accounts: null,
          fee: null,
          preBalances: null,
          preTokenBalances: null,
          loadedAddresses: null,
        });
      },
    };
    await observeTransaction(await request(), rpc);
    expect(slots).toEqual([77n]);
  });
});

describe('derived accounts', () => {
  it('derives the same associated token account as the official client', async () => {
    const [official] = await findAssociatedTokenPda({
      owner: WALLET,
      mint: USDC_MINT,
      tokenProgram: TOKEN_PROGRAM,
    });
    expect(await associatedTokenAddress(WALLET, USDC_MINT)).toBe(official);
  });

  it('derives one account per registry token', async () => {
    const expected = await Promise.all(
      [SOL_MINT, USDC_MINT, USDT_MINT].map((mint) => associatedTokenAddress(WALLET, mint)),
    );
    expect(await userTokenAccountsOf(WALLET)).toEqual(expected);
  });
});

describe('parseTokenAccount', () => {
  const account = tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 5n });

  it('reads a token account', () => {
    expect(parseTokenAccount(account)).toMatchObject({
      mint: USDC_MINT,
      owner: WALLET,
      amount: 5n,
      delegate: null,
    });
  });

  it.each([
    ['another program’s account', { ...account, programOwner: FRIEND }],
    [
      'an uninitialized account',
      { ...account, data: Uint8Array.from(account.data).fill(0, 108, 109) },
    ],
    ['a broken option tag', { ...account, data: Uint8Array.from(account.data).fill(7, 72, 73) }],
    ['a short account', { ...account, data: account.data.slice(0, 100) }],
    [
      'a Token-2022 mint',
      { ...account, programOwner: TOKEN_2022_PROGRAM, data: Uint8Array.from([...account.data, 1]) },
    ],
  ])('returns null for %s', (_label, raw) => {
    expect(parseTokenAccount(raw)).toBeNull();
  });
});
