import 'server-only';
import type { Address } from '@solana/kit';
import { associatedTokenAddress, mintOf } from '@voxsol/solana/observe';
import { allowanceAddresses, type OwnAllowance } from '@/features/allowance/server/own-allowances';
import type { ChainSource, ListingCursor } from './cursor';

/** Every account that is the user's, on this page of the listing. */
export interface OwnAccounts {
  /** The main wallet: the one first use bound to the account. */
  readonly wallet: Address;
  /** The account each list reads, or null for an allowance the user doesn't have. */
  readonly lists: Readonly<Record<ChainSource, Address | null>>;
  /** The user's AI allowances, newest first. */
  readonly allowances: readonly OwnAllowance[];
  /** All of them together: money that ends up in one of these never left the user. */
  readonly addresses: ReadonlySet<string>;
}

/** The accounts of a wallet with these allowances, all worked out from the wallet alone. */
export async function accountsOf(
  wallet: Address,
  allowances: readonly OwnAllowance[],
): Promise<OwnAccounts> {
  const [sol, usdc, usdt] = await Promise.all([
    associatedTokenAddress(wallet, mintOf('SOL')),
    associatedTokenAddress(wallet, mintOf('USDC')),
    associatedTokenAddress(wallet, mintOf('USDT')),
  ]);
  // Every use of an allowance names its config account; a transfer to its wallet need not.
  const list = (index: number) => allowances[index]?.config ?? null;
  return {
    wallet,
    lists: {
      wallet,
      USDC: usdc,
      USDT: usdt,
      allowance1: list(0),
      allowance2: list(1),
      allowance3: list(2),
    },
    allowances,
    addresses: new Set([
      wallet,
      ...[sol, usdc, usdt],
      ...allowances.flatMap((each) => [each.config, each.wallet, ...each.tokenAccounts]),
    ]),
  };
}

/**
 * The user's accounts for a page. The first page asks the chain which
 * allowances there are (one call, `look`); every later one takes them from
 * the cursor. A listing that doesn't read the chain asks nothing.
 */
export async function accountsForPage(
  wallet: Address,
  cursor: ListingCursor,
  look: () => Promise<readonly OwnAllowance[]>,
): Promise<OwnAccounts> {
  if (cursor.allowances !== null) {
    const known = cursor.allowances.map((n) => allowanceAddresses(wallet, n));
    return accountsOf(wallet, await Promise.all(known));
  }
  return accountsOf(wallet, typeof cursor.chain === 'string' ? [] : await look());
}
