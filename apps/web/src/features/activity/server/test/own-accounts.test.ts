import type { Address } from '@solana/kit';
import { associatedTokenAddress, mintOf } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { allowanceAddresses } from '@/features/allowance/server/own-allowances';
import { addressOf } from '@/server/test/support/test-wallet';
import { FIRST_PAGE, type ListingCursor } from '../cursor';
import { accountsForPage, accountsOf } from '../own-accounts';

const WALLET = addressOf(1);
const allowances = await Promise.all([3, 1, 0, 2].map((n) => allowanceAddresses(WALLET, n)));
const notAsked = () => Promise.reject(new Error('the chain was asked'));

describe('the accounts that are the user’s', () => {
  it('counts the wallet, its token accounts and every account of every allowance', async () => {
    const own = await accountsOf(WALLET, allowances);
    const mine = await Promise.all(
      (['SOL', 'USDC', 'USDT'] as const).map((token) =>
        associatedTokenAddress(WALLET, mintOf(token)),
      ),
    );
    const theirs = allowances.flatMap((each) => [each.config, each.wallet, ...each.tokenAccounts]);
    expect([...own.addresses].sort()).toEqual([WALLET, ...mine, ...theirs].sort());
    expect(own.addresses.size).toBe(4 + 4 * 5);
    expect(own.addresses.has(addressOf(2))).toBe(false);
  });

  it('reads the history of the first three allowances, and of none the user doesn’t have', async () => {
    const { lists } = await accountsOf(WALLET, allowances);
    expect([lists.allowance1, lists.allowance2, lists.allowance3]).toEqual(
      allowances.slice(0, 3).map(({ config }) => config),
    );
    const none = await accountsOf(WALLET, []);
    expect([none.lists.allowance1, none.lists.allowance2, none.lists.allowance3]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe('the accounts for a page', () => {
  it('asks the chain on the first page, and takes them from the cursor after it', async () => {
    let looks = 0;
    const look = () => {
      looks += 1;
      return Promise.resolve(allowances);
    };
    const first = await accountsForPage(WALLET, FIRST_PAGE, look);
    expect(looks).toBe(1);
    const next: ListingCursor = { ...FIRST_PAGE, allowances: [3, 1, 0, 2] };
    expect(await accountsForPage(WALLET, next, notAsked)).toEqual(first);
  });

  it('works them out for the signed-in wallet, whatever numbers the cursor names', async () => {
    const other: Address = addressOf(2);
    const cursor: ListingCursor = { ...FIRST_PAGE, allowances: [0] };
    const [mine, theirs] = await Promise.all([
      accountsForPage(WALLET, cursor, notAsked),
      accountsForPage(other, cursor, notAsked),
    ]);
    expect([...mine.addresses].filter((address) => theirs.addresses.has(address))).toEqual([]);
  });

  it('asks nothing for a listing that no longer reads the chain', async () => {
    for (const chain of ['unavailable', 'cut'] as const) {
      const cursor: ListingCursor = { ledger: 'start', chain, allowances: null };
      expect((await accountsForPage(WALLET, cursor, notAsked)).allowances).toEqual([]);
    }
  });
});
