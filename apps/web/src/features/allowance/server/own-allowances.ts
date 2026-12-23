import 'server-only';
import type { Address } from '@solana/kit';
import {
  allowanceId,
  discoverAllowances,
  findAllowanceTokenAccount,
  findSwigAccounts,
  type DiscoveryRead,
} from '@voxsol/allowance';
import { ALLOWANCE_TOKENS } from '../constants';

/**
 * Which AI allowances are a user's own, for the two server reads that show
 * their money: Activity and the portfolio. The server only looks. Setting
 * up, stopping and bringing money home run their own full scan in the
 * browser, and nothing here signs, builds or decides a transaction.
 */

/**
 * How many allowance ids the server looks at: what one getMultipleAccounts
 * answers. Setup takes the lowest free id and an allowance's account stays on
 * chain after it is stopped, so a twenty-first allowance would be the first
 * one this misses.
 */
export const SERVER_SCAN_IDS = 20;

/** One of a user's allowances, by the addresses only it has. */
export interface OwnAllowance {
  readonly n: number;
  /** The Swig account that holds its limits. Every use of the allowance names it. */
  readonly config: Address;
  /** The address its money is under. */
  readonly wallet: Address;
  /** Its token accounts, in the order of ALLOWANCE_TOKENS: wrapped SOL, USDC, USDT. */
  readonly tokenAccounts: readonly Address[];
}

/** The chain could not say which allowances a wallet has. Never read as having none. */
export class AllowancesUnknown extends Error {
  override readonly name = 'AllowancesUnknown';
}

/** The addresses of a wallet's allowance `n`, worked out from the wallet alone. */
export async function allowanceAddresses(main: Address, n: number): Promise<OwnAllowance> {
  const { config, wallet } = await findSwigAccounts(await allowanceId(main, n));
  const tokenAccounts = await Promise.all(
    ALLOWANCE_TOKENS.map((token) => findAllowanceTokenAccount(wallet, token.mint)),
  );
  return { n, config, wallet, tokenAccounts };
}

/**
 * The allowances on chain whose root is this wallet, newest first. Anyone can
 * open a Swig account at an id worked out from someone else's wallet, so an
 * account with another root is left out: its history is not this user's.
 */
export async function ownAllowances(
  main: Address,
  read: DiscoveryRead,
): Promise<readonly OwnAllowance[]> {
  const found = await discoverAllowances(main, read, SERVER_SCAN_IDS);
  if (!found.ok) throw new AllowancesUnknown('The allowance accounts could not be read.');
  const ours = found.accounts.filter((account) => account.kind === 'ours').map(({ n }) => n);
  return Promise.all(ours.sort((a, b) => b - a).map((n) => allowanceAddresses(main, n)));
}
