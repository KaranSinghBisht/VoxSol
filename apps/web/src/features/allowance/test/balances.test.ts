import { getAddressEncoder, type Address } from '@solana/kit';
import { findAllowanceTokenAccount, findSwigWalletAddress } from '@voxsol/allowance';
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '@voxsol/solana/check';
import { associatedTokenAddress } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import {
  hasSpendableFunds,
  readBalances,
  spendableOf,
  type AllowanceBalances,
  type BalancesRead,
  type BalancesResult,
} from '../balances';
import { ALLOWANCE_TOKENS } from '../constants';
import { addressOf, rawAccount } from './helpers';

/**
 * Reading what one ours account holds: the wallet, its rent-exempt minimum,
 * and the three derived token accounts. A missing account is absent. A
 * holding that can't come home is stuck, and is not spendable. Anything else at that address
 * is unexpected and not counted. A failed read is unavailable, not a throw.
 * hasSpendableFunds treats the wallet's own rent as not funds.
 */

const addressEncoder = getAddressEncoder();

interface TokenBytes {
  readonly state?: number;
  readonly native?: boolean;
}

/** A 165-byte classic token account: mint, owner, amount, state, optional native flag. */
function tokenData(
  mint: Address,
  owner: Address,
  amount: bigint,
  options: TokenBytes = {},
): Uint8Array {
  const data = new Uint8Array(165);
  const view = new DataView(data.buffer);
  data.set(addressEncoder.encode(mint), 0);
  data.set(addressEncoder.encode(owner), 32);
  view.setBigUint64(64, amount, true);
  data[108] = options.state ?? 1;
  if (options.native === true) view.setUint32(109, 1, true);
  return data;
}

const main = addressOf(6);
const mainAccounts = await Promise.all(
  ALLOWANCE_TOKENS.map((token) => associatedTokenAddress(main, token.mint)),
);
const wallet = await findSwigWalletAddress(addressOf(5));
const tokenAccounts = await Promise.all(
  ALLOWANCE_TOKENS.map((token) => findAllowanceTokenAccount(wallet, token.mint)),
);
const solMint = ALLOWANCE_TOKENS[0]?.mint;
const usdcMint = ALLOWANCE_TOKENS[1]?.mint;
const usdtMint = ALLOWANCE_TOKENS[2]?.mint;
if (solMint === undefined || usdcMint === undefined || usdtMint === undefined) {
  throw new Error('allowance tokens');
}

interface WalletFixture {
  readonly lamports: bigint;
  readonly data?: Uint8Array;
  readonly programOwner?: Address;
  readonly executable?: boolean;
}

interface TokenFixture {
  readonly lamports: bigint;
  readonly data: Uint8Array;
  readonly programOwner: Address;
}

/** A read that answers the wallet, the rent, and for each mint the allowance's account and the main wallet's. */
function readWith(
  walletAccount: WalletFixture,
  rent: bigint,
  perAccount: (account: Address, mint: Address) => TokenFixture | null,
  perMainAccount: (mint: Address) => TokenFixture | null = () => null,
): BalancesRead {
  return {
    account(address) {
      expect(address).toBe(wallet);
      return Promise.resolve(
        rawAccount({
          lamports: walletAccount.lamports,
          data: walletAccount.data,
          programOwner: walletAccount.programOwner,
          executable: walletAccount.executable,
        }),
      );
    },
    accounts(addresses) {
      expect(addresses).toEqual([...tokenAccounts, ...mainAccounts]);
      return Promise.resolve({
        slot: 100n,
        accounts: addresses.map((account, index) => {
          const mint = ALLOWANCE_TOKENS[index % ALLOWANCE_TOKENS.length]?.mint;
          if (mint === undefined) return null;
          const answer =
            index < tokenAccounts.length ? perAccount(account, mint) : perMainAccount(mint);
          return answer === null ? null : rawAccount(answer);
        }),
      });
    },
    rentExemption(dataLength) {
      expect(dataLength).toBe(walletAccount.data?.length ?? 0);
      return Promise.resolve(rent);
    },
  };
}

interface OwnedOptions {
  readonly state?: number;
  readonly native?: boolean;
  readonly programOwner?: Address;
}

/** A wallet-owned token account. Wrapped SOL is native unless the call says otherwise. */
function ownedToken(
  _account: Address,
  mint: Address,
  amount: bigint,
  lamports: bigint,
  options: OwnedOptions = {},
): TokenFixture {
  const native = options.native ?? mint === solMint;
  return {
    lamports,
    programOwner: options.programOwner ?? TOKEN_PROGRAM,
    data: tokenData(mint, wallet, amount, { state: options.state, native }),
  };
}

async function opened(read: BalancesRead): Promise<Extract<BalancesResult, { ok: true }>> {
  const result = await readBalances(addressOf(5), main, read);
  if (!result.ok) throw new Error('expected balances');
  return result;
}

describe('readBalances', () => {
  it('reads the wallet, its rent-exempt minimum and the three token accounts', async () => {
    const read = readWith({ lamports: 5_000_000n }, 890_880n, (account, mint) => {
      if (mint === solMint) return ownedToken(account, mint, 1_000_000_000n, 2_000_000_000n);
      if (mint === usdcMint) return ownedToken(account, mint, 1_000_000n, 2_039_280n);
      return ownedToken(account, mint, 2_000_000n, 2_039_280n);
    });
    const result = await opened(read);
    expect(result.unexpected).toEqual([]);
    expect(result.balances.stuck).toEqual([]);
    expect(result.balances.wallet).toBe(wallet);
    expect(result.balances.walletLamports).toBe(5_000_000n);
    expect(result.balances.rentExemptMinimum).toBe(890_880n);
    expect(result.balances.wrappedSol).toEqual({
      account: tokenAccounts[0],
      lamports: 2_000_000_000n,
      amount: 1_000_000_000n,
      state: 'initialized',
    });
    expect(result.balances.tokens).toEqual([
      {
        mint: usdcMint,
        decimals: 6,
        amount: 1_000_000n,
        account: tokenAccounts[1],
        state: 'initialized',
      },
      {
        mint: usdtMint,
        decimals: 6,
        amount: 2_000_000n,
        account: tokenAccounts[2],
        state: 'initialized',
      },
    ]);
  });

  it('reports an account with the wrong owner, wrong mint or unreadable data as unexpected', async () => {
    const read = readWith({ lamports: 5_000_000n }, 890_880n, (account, mint) => {
      if (mint === solMint) {
        return { lamports: 1n, programOwner: SYSTEM_PROGRAM, data: new Uint8Array() };
      }
      if (mint === usdcMint) return ownedToken(account, addressOf(9), 1_000_000n, 2_039_280n);
      return {
        lamports: 2_039_280n,
        programOwner: TOKEN_PROGRAM,
        data: tokenData(mint, addressOf(7), 2_000_000n),
      };
    });
    const result = await opened(read);
    expect(result.balances.wrappedSol).toBeNull();
    expect(result.balances.tokens).toEqual([]);
    expect(result.unexpected).toEqual(
      ALLOWANCE_TOKENS.map((token, index) => ({
        kind: 'token',
        account: tokenAccounts[index],
        mint: token.mint,
      })),
    );
  });

  it('does not report a missing token account as unexpected, and does not count it', async () => {
    const read = readWith({ lamports: 890_880n }, 890_880n, () => null);
    const result = await opened(read);
    expect(result.unexpected).toEqual([]);
    expect(result.balances.stuck).toEqual([]);
    expect(result.balances.wrappedSol).toBeNull();
    expect(result.balances.tokens).toEqual([]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('does not report a missing wallet as unexpected', async () => {
    const read: BalancesRead = {
      account(address) {
        expect(address).toBe(wallet);
        return Promise.resolve(null);
      },
      accounts: (addresses) => Promise.resolve({ slot: 100n, accounts: addresses.map(() => null) }),
      rentExemption(dataLength) {
        expect(dataLength).toBe(0);
        return Promise.resolve(890_880n);
      },
    };
    const result = await opened(read);
    expect(result.unexpected).toEqual([]);
    expect(result.balances.walletLamports).toBe(0n);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('counts a native wrapped SOL account even when its token amount is zero', async () => {
    const read = readWith({ lamports: 890_880n }, 890_880n, (account, mint) => {
      if (mint === solMint) return ownedToken(account, mint, 0n, 2_039_280n);
      return null;
    });
    const result = await opened(read);
    expect(result.unexpected).toEqual([]);
    expect(result.balances.wrappedSol).toEqual({
      account: tokenAccounts[0],
      lamports: 2_039_280n,
      amount: 0n,
      state: 'initialized',
    });
    expect(hasSpendableFunds(result.balances)).toBe(true);
    // It comes home when the account is closed; until then no swap can spend it.
    expect(spendableOf(result.balances, solMint)).toBe(0n);
  });

  it('does not count a wallet that holds data, and still asks rent for that length', async () => {
    const read = readWith({ lamports: 5_000_000n, data: new Uint8Array(32) }, 890_880n, () => null);
    const result = await opened(read);
    expect(result.balances.walletLamports).toBe(0n);
    expect(result.balances.rentExemptMinimum).toBe(890_880n);
    expect(result.unexpected).toEqual([{ kind: 'wallet', account: wallet }]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('does not count a wallet owned by another program', async () => {
    const read = readWith(
      { lamports: 5_000_000n, programOwner: TOKEN_PROGRAM },
      890_880n,
      () => null,
    );
    const result = await opened(read);
    expect(result.balances.walletLamports).toBe(0n);
    expect(result.unexpected).toEqual([{ kind: 'wallet', account: wallet }]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('does not count an executable wallet', async () => {
    const read = readWith({ lamports: 5_000_000n, executable: true }, 890_880n, () => null);
    const result = await opened(read);
    expect(result.balances.walletLamports).toBe(0n);
    expect(result.unexpected).toEqual([{ kind: 'wallet', account: wallet }]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('lists a frozen token as stuck, apart from spendable holdings', async () => {
    const read = readWith({ lamports: 890_880n }, 890_880n, (account, mint) => {
      if (mint !== usdcMint) return null;
      return ownedToken(account, mint, 1_000_000n, 2_039_280n, { state: 2 });
    });
    const result = await opened(read);
    expect(result.balances.tokens).toEqual([]);
    expect(result.balances.stuck).toEqual([
      {
        mint: usdcMint,
        decimals: 6,
        amount: 1_000_000n,
        account: tokenAccounts[1],
        reason: 'frozen',
      },
    ]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  describe('when the main wallet cannot take a token', () => {
    /** USDC and USDT in the allowance, and this at the main wallet's own USDC address. */
    async function withMainUsdc(fixture: TokenFixture | null, usdc = 1_000_000n) {
      const read = readWith(
        { lamports: 890_880n },
        890_880n,
        (account, mint) =>
          mint === solMint ? null : ownedToken(account, mint, mint === usdcMint ? usdc : 7n, 1n),
        (mint) => (mint === usdcMint ? fixture : null),
      );
      const { balances } = await opened(read);
      return {
        home: balances.tokens.map((token) => token.mint),
        stuck: balances.stuck.map((token) => [token.mint, token.reason]),
      };
    }
    const token = (data: Uint8Array, programOwner: Address = TOKEN_PROGRAM): TokenFixture => ({
      lamports: 2_039_280n,
      programOwner,
      data,
    });
    const both = { home: [usdcMint, usdtMint], stuck: [] };
    const onlyUsdt = { home: [usdtMint], stuck: [[usdcMint, 'cannot_receive']] };

    it('leaves that one out and brings the others', async () => {
      const frozen = token(tokenData(usdcMint, main, 0n, { state: 2 }));
      const handedOver = token(tokenData(usdcMint, addressOf(8), 0n));
      const otherMint = token(tokenData(usdtMint, main, 0n));
      const other2022 = token(tokenData(usdcMint, main, 0n), TOKEN_2022_PROGRAM);
      for (const fixture of [frozen, handedOver, otherMint, other2022]) {
        expect(await withMainUsdc(fixture)).toEqual(onlyUsdt);
      }
    });

    it('is not so when the account is plainly its own, not open yet, or only dusted', async () => {
      const dusted = { lamports: 1n, programOwner: SYSTEM_PROGRAM, data: new Uint8Array() };
      const own = token(tokenData(usdcMint, main, 5n));
      for (const fixture of [own, dusted, null]) {
        expect(await withMainUsdc(fixture)).toEqual(both);
      }
    });

    it('does not matter for a token there is none of: its account can still be closed', async () => {
      const frozen = token(tokenData(usdcMint, main, 0n, { state: 2 }));
      expect(await withMainUsdc(frozen, 0n)).toEqual(both);
    });
  });

  it('does not count a frozen native wrapped SOL account as wrapped SOL', async () => {
    const read = readWith({ lamports: 890_880n }, 890_880n, (account, mint) => {
      if (mint !== solMint) return null;
      return ownedToken(account, mint, 1n, 2_039_280n, { state: 2, native: true });
    });
    const result = await opened(read);
    expect(result.balances.wrappedSol).toBeNull();
    expect(result.balances.stuck).toEqual([
      {
        mint: solMint,
        decimals: 9,
        amount: 1n,
        account: tokenAccounts[0],
        reason: 'frozen',
      },
    ]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('does not count a Token-2022 account', async () => {
    const data = tokenData(usdcMint, wallet, 1_000_000n, { state: 1 });
    const extended = new Uint8Array(166);
    extended.set(data);
    extended[165] = 2;
    const read = readWith({ lamports: 890_880n }, 890_880n, (_account, mint) => {
      if (mint !== usdcMint) return null;
      return { lamports: 2_039_280n, programOwner: TOKEN_2022_PROGRAM, data: extended };
    });
    const result = await opened(read);
    expect(result.balances.tokens).toEqual([]);
    expect(result.unexpected).toEqual([
      { kind: 'token', account: tokenAccounts[1], mint: usdcMint },
    ]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('does not count wrapped SOL that is not a native account', async () => {
    const read = readWith({ lamports: 890_880n }, 890_880n, (account, mint) => {
      if (mint !== solMint) return null;
      return ownedToken(account, mint, 0n, 2_039_280n, { native: false });
    });
    const result = await opened(read);
    expect(result.balances.wrappedSol).toBeNull();
    expect(result.unexpected).toEqual([
      { kind: 'token', account: tokenAccounts[0], mint: solMint },
    ]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('does not count a token account whose state is neither initialized nor frozen', async () => {
    const read = readWith({ lamports: 890_880n }, 890_880n, (account, mint) => {
      if (mint !== usdcMint) return null;
      return ownedToken(account, mint, 5n, 2_039_280n, { state: 3 });
    });
    const result = await opened(read);
    expect(result.balances.tokens).toEqual([]);
    expect(result.balances.stuck).toEqual([]);
    expect(result.unexpected).toEqual([
      { kind: 'token', account: tokenAccounts[1], mint: usdcMint },
    ]);
    expect(hasSpendableFunds(result.balances)).toBe(false);
  });

  it('is unavailable when the token read answers more accounts than it was asked', async () => {
    const read: BalancesRead = {
      account: () => Promise.resolve(rawAccount({ lamports: 1n })),
      accounts: () => Promise.resolve({ slot: 100n, accounts: Array<null>(7).fill(null) }),
      rentExemption: () => Promise.resolve(1n),
    };
    expect(await readBalances(addressOf(5), main, read)).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });

  it('is unavailable, not an empty allowance, when a read throws', async () => {
    const read: BalancesRead = {
      account: () => Promise.reject(new Error('down')),
      accounts: () => Promise.resolve({ slot: 100n, accounts: [] }),
      rentExemption: () => Promise.resolve(1n),
    };
    await expect(readBalances(addressOf(5), main, read)).resolves.toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });
});

describe('hasSpendableFunds', () => {
  const empty: AllowanceBalances = {
    wallet,
    walletLamports: 890_880n,
    rentExemptMinimum: 890_880n,
    wrappedSol: null,
    tokens: [],
    stuck: [],
  };

  it('is false when lamports equal the rent minimum, amounts are 0 and wrapped SOL is absent', () => {
    expect(
      hasSpendableFunds({
        ...empty,
        tokens: [
          {
            mint: usdcMint,
            decimals: 6,
            amount: 0n,
            account: tokenAccounts[1] as Address,
            state: 'initialized',
          },
        ],
      }),
    ).toBe(false);
  });

  it('is true for any one of a token amount, a wrapped SOL account, or lamports above rent', () => {
    expect(
      hasSpendableFunds({
        ...empty,
        tokens: [
          {
            mint: usdcMint,
            decimals: 6,
            amount: 1n,
            account: tokenAccounts[1] as Address,
            state: 'initialized',
          },
        ],
      }),
    ).toBe(true);
    expect(
      hasSpendableFunds({
        ...empty,
        wrappedSol: {
          account: tokenAccounts[0] as Address,
          lamports: 1n,
          amount: 0n,
          state: 'initialized',
        },
      }),
    ).toBe(true);
    expect(hasSpendableFunds({ ...empty, walletLamports: 890_881n })).toBe(true);
  });
});
