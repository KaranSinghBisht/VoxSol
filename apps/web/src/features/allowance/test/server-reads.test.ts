import { getAddressEncoder, type Address } from '@solana/kit';
import {
  allowanceId,
  findAllowanceTokenAccount,
  findSwigAccounts,
  SWIG_PROGRAM_ADDRESS,
} from '@voxsol/allowance';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '@voxsol/solana/check';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { readBalances } from '../balances';
import { ALLOWANCE_TOKENS } from '../constants';
import { LEFTOVER_LAMPORTS, readAllowanceHoldings } from '../server/allowance-holdings';
import { AllowancesUnknown, ownAllowances, SERVER_SCAN_IDS } from '../server/own-allowances';
import { addressOf, rawAccount, swigConfig, SYSTEM_PROGRAM } from './helpers';

/**
 * The server's two reads of a user's AI allowances: which ones are theirs,
 * and what is in them. Both answer from a stand-in chain, a map of accounts,
 * asked the way getMultipleAccounts is.
 */

const MAIN = addressOf(1);
const STRANGER = addressOf(2);
/** What Solana kept in a real allowance wallet, emptied on 15 Dec 2026. */
const RENT_LEFT = 329_600n;

const [SOL, USDC, USDT] = ALLOWANCE_TOKENS.map(({ mint }) => mint) as [Address, Address, Address];

type World = Map<Address, RawAccount>;

function chainOf(world: World) {
  const asked: number[] = [];
  const read = (addresses: readonly Address[]) => {
    asked.push(addresses.length);
    return Promise.resolve({
      slot: 100n,
      accounts: addresses.map((address) => world.get(address) ?? null),
    });
  };
  return { read, asked };
}

/** Puts allowance `n` of `main` on the chain, with `root` as the key that owns it. */
async function open(world: World, n: number, main = MAIN, root = main): Promise<Address> {
  const id = await allowanceId(main, n);
  const { config, wallet } = await findSwigAccounts(id);
  const roles = [{ id: 0, authority: root, actions: [{ kind: 'all' as const }] }];
  world.set(
    config,
    rawAccount({ programOwner: SWIG_PROGRAM_ADDRESS, data: swigConfig(roles, { id }) }),
  );
  return wallet;
}

function tokenData(mint: Address, owner: Address, amount: bigint, native: boolean): Uint8Array {
  const encoder = getAddressEncoder();
  const data = new Uint8Array(165);
  const view = new DataView(data.buffer);
  data.set(encoder.encode(mint), 0);
  data.set(encoder.encode(owner), 32);
  view.setBigUint64(64, amount, true);
  data[108] = 1;
  if (native) view.setUint32(109, 1, true);
  return data;
}

interface TokenAccountFields {
  readonly lamports?: bigint;
  readonly owner?: Address;
  readonly mint?: Address;
  readonly program?: Address;
  readonly native?: boolean;
}

/** Puts a token account at the allowance's own address for `mint`. */
async function fund(
  world: World,
  wallet: Address,
  mint: Address,
  amount: bigint,
  fields: TokenAccountFields = {},
): Promise<void> {
  world.set(
    await findAllowanceTokenAccount(wallet, mint),
    rawAccount({
      lamports: fields.lamports ?? 754_475n,
      programOwner: fields.program ?? TOKEN_PROGRAM,
      data: tokenData(
        fields.mint ?? mint,
        fields.owner ?? wallet,
        amount,
        fields.native ?? mint === SOL,
      ),
    }),
  );
}

describe('which allowances are the user’s', () => {
  it('lists every one of theirs on chain, newest first, from one read', async () => {
    const world: World = new Map();
    const wallets = [await open(world, 0), await open(world, 2), await open(world, 5)];
    const { read, asked } = chainOf(world);
    const found = await ownAllowances(MAIN, read);
    expect(found.map(({ n }) => n)).toEqual([5, 2, 0]);
    expect(found.map(({ wallet }) => wallet)).toEqual(wallets.reverse());
    expect(asked).toEqual([SERVER_SCAN_IDS]);
  });

  it('gives the token accounts its money is in, in the tokens’ own order', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    const [found] = await ownAllowances(MAIN, chainOf(world).read);
    expect(found?.tokenAccounts).toEqual(
      await Promise.all([SOL, USDC, USDT].map((mint) => findAllowanceTokenAccount(wallet, mint))),
    );
  });

  it('leaves out an account a stranger opened at the user’s own address', async () => {
    const world: World = new Map();
    await open(world, 0, MAIN, STRANGER);
    await open(world, 1);
    const found = await ownAllowances(MAIN, chainOf(world).read);
    expect(found.map(({ n }) => n)).toEqual([1]);
  });

  it('has none for a wallet that never opened one', async () => {
    expect(await ownAllowances(MAIN, chainOf(new Map()).read)).toEqual([]);
  });

  it.each([
    ['throws', () => Promise.reject(new Error('offline'))],
    ['is short', () => Promise.resolve({ slot: 1n, accounts: [] })],
  ])('throws when the read %s: never the same as having none', async (_label, read) => {
    await expect(ownAllowances(MAIN, read)).rejects.toBeInstanceOf(AllowancesUnknown);
  });
});

describe('what the user’s allowances hold', () => {
  it('is the wallet’s SOL, everything in its wrapped SOL account, and its tokens', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    world.set(wallet, rawAccount({ lamports: 5_000_000n }));
    await fund(world, wallet, SOL, 10_000_000n, { lamports: 10_754_475n });
    await fund(world, wallet, USDC, 1_000_000n);
    await fund(world, wallet, USDT, 2_500_000n);
    const { read, asked } = chainOf(world);
    expect(await readAllowanceHoldings(MAIN, read)).toEqual({
      lamports: 5_000_000n,
      tokenAccounts: [
        { mint: SOL, amount: 10_754_475n },
        { mint: USDC, amount: 1_000_000n },
        { mint: USDT, amount: 2_500_000n },
      ],
    });
    // One read to find them and one for the money.
    expect(asked).toEqual([SERVER_SCAN_IDS, 4]);
  });

  it('is the same money the allowance card shows for the same accounts', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    world.set(wallet, rawAccount({ lamports: 7_000_000n }));
    await fund(world, wallet, SOL, 3_000_000n, { lamports: 3_754_475n });
    await fund(world, wallet, USDC, 965_100n);
    const { read } = chainOf(world);
    const { config } = await findSwigAccounts(await allowanceId(MAIN, 0));
    const card = await readBalances(config, MAIN, {
      account: (address) => Promise.resolve(world.get(address) ?? null),
      accounts: read,
      rentExemption: () => Promise.resolve(890_880n),
    });
    if (!card.ok) throw new Error('expected the card to read');
    expect(await readAllowanceHoldings(MAIN, read)).toEqual({
      lamports: card.balances.walletLamports,
      tokenAccounts: [
        { mint: SOL, amount: card.balances.wrappedSol?.lamports },
        ...card.balances.tokens.map(({ mint, amount }) => ({ mint, amount })),
      ],
    });
  });

  it('adds up two allowances', async () => {
    const world: World = new Map();
    const [first, second] = [await open(world, 0), await open(world, 1)];
    world.set(first, rawAccount({ lamports: 2_000_000n }));
    world.set(second, rawAccount({ lamports: 3_000_000n }));
    await fund(world, first, USDC, 4n);
    await fund(world, second, USDC, 5n);
    const held = await readAllowanceHoldings(MAIN, chainOf(world).read);
    expect(held?.lamports).toBe(5_000_000n);
    expect(held?.tokenAccounts.map(({ amount }) => amount).sort()).toEqual([4n, 5n]);
  });

  it('is nothing once everything came home: the rent Solana keeps is not money', async () => {
    const world: World = new Map();
    world.set(await open(world, 0), rawAccount({ lamports: RENT_LEFT }));
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toBeNull();
    expect(RENT_LEFT).toBeLessThan(LEFTOVER_LAMPORTS);
  });

  it('counts SOL from the first lamport over what may be left behind', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    world.set(wallet, rawAccount({ lamports: LEFTOVER_LAMPORTS }));
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toBeNull();
    world.set(wallet, rawAccount({ lamports: LEFTOVER_LAMPORTS + 1n }));
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toEqual({
      lamports: LEFTOVER_LAMPORTS + 1n,
      tokenAccounts: [],
    });
  });

  it('is still money when that rent sits beside a token', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    world.set(wallet, rawAccount({ lamports: RENT_LEFT }));
    await fund(world, wallet, USDC, 1n);
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toEqual({
      lamports: RENT_LEFT,
      tokenAccounts: [{ mint: USDC, amount: 1n }],
    });
  });

  it('is nothing for a wallet with no allowance, and asks for no balances', async () => {
    const { read, asked } = chainOf(new Map());
    expect(await readAllowanceHoldings(MAIN, read)).toBeNull();
    expect(asked).toEqual([SERVER_SCAN_IDS]);
  });

  it('never counts the money in an account a stranger opened at the user’s address', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0, MAIN, STRANGER);
    world.set(wallet, rawAccount({ lamports: 9_000_000_000n }));
    await fund(world, wallet, USDC, 9_000_000n);
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toBeNull();
  });

  it.each<[string, TokenAccountFields]>([
    ['belongs to somebody else', { owner: STRANGER }],
    ['is for another token', { mint: USDT }],
    ['is under Token-2022', { program: TOKEN_2022_PROGRAM }],
    ['is no token account at all', { program: SYSTEM_PROGRAM }],
  ])('leaves out a token account that %s', async (_label, fields) => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    await fund(world, wallet, USDC, 1_000_000n, fields);
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toBeNull();
  });

  it('leaves out wrapped SOL that is not native, and a wallet that is not a plain one', async () => {
    const world: World = new Map();
    const wallet = await open(world, 0);
    await fund(world, wallet, SOL, 8_000_000n, { lamports: 8_754_475n, native: false });
    world.set(wallet, rawAccount({ lamports: 6_000_000n, data: new Uint8Array(1) }));
    expect(await readAllowanceHoldings(MAIN, chainOf(world).read)).toBeNull();
  });

  it('throws when the balances come back short, instead of reading them as zero', async () => {
    const world: World = new Map();
    await open(world, 0);
    const { read } = chainOf(world);
    let reads = 0;
    const short = async (addresses: readonly Address[]) => {
      reads += 1;
      const answer = await read(addresses);
      return reads === 1 ? answer : { ...answer, accounts: answer.accounts.slice(1) };
    };
    await expect(readAllowanceHoldings(MAIN, short)).rejects.toBeInstanceOf(AllowancesUnknown);
  });

  it('throws when the balances can’t be read at all', async () => {
    const world: World = new Map();
    await open(world, 0);
    const { read } = chainOf(world);
    let reads = 0;
    const failing = (addresses: readonly Address[]) => {
      reads += 1;
      return reads === 1 ? read(addresses) : Promise.reject(new Error('offline'));
    };
    await expect(readAllowanceHoldings(MAIN, failing)).rejects.toThrow('offline');
  });
});
