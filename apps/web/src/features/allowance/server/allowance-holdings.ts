import 'server-only';
import type { Address } from '@solana/kit';
import type { DiscoveryRead } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import type { TokenAccountBalance, WalletBalances } from '@/features/portfolio/holdings';
import { counted, plainWallet } from '../balances';
import { ALLOWANCE_TOKENS, type AllowanceToken } from '../constants';
import { AllowancesUnknown, ownAllowances, type OwnAllowance } from './own-allowances';

/**
 * What a user's AI allowances hold, for the one total on Home. The rules for
 * what counts, and the amounts, are the allowance card's own (balances.ts):
 * SOL is the wallet's lamports plus everything in its wrapped SOL account
 * (closing that account returns it all, rent included), then USDC and USDT.
 */

/**
 * SOL at or below this, with no tokens beside it, is not money the user put
 * there: it is the least Solana keeps in an open account, which Move home
 * has to leave behind (330 thousand lamports on 15 Dec 2026). Counting it
 * would show a few rupees in an allowance that was emptied.
 */
export const LEFTOVER_LAMPORTS = 1_000_000n;

const ACCOUNTS_EACH = 1 + ALLOWANCE_TOKENS.length;

/** The balance in one token account: 0 when nothing the allowance owns is there. */
function tokenBalance(raw: RawAccount | null, token: AllowanceToken, wallet: Address): bigint {
  if (raw === null) return 0n;
  const holding = counted(raw, token, wallet);
  if (holding === 'unexpected') return 0n;
  return token.symbol === 'SOL' ? raw.lamports : holding.amount;
}

/** One allowance's money, or null when only the leftover rent is there. */
function heldBy(
  allowance: OwnAllowance,
  raws: readonly (RawAccount | null)[],
): WalletBalances | null {
  const [walletRaw = null, ...tokenRaws] = raws;
  const lamports = walletRaw !== null && plainWallet(walletRaw) ? walletRaw.lamports : 0n;
  const tokenAccounts = ALLOWANCE_TOKENS.flatMap((token, index): TokenAccountBalance[] => {
    const amount = tokenBalance(tokenRaws[index] ?? null, token, allowance.wallet);
    return amount === 0n ? [] : [{ mint: token.mint, amount }];
  });
  if (tokenAccounts.length === 0 && lamports <= LEFTOVER_LAMPORTS) return null;
  return { lamports, tokenAccounts };
}

/**
 * The money in all of a user's allowances together, or null when there is
 * none: no allowance, or only emptied ones. Throws when the chain doesn't
 * answer, which is never the same as holding nothing.
 */
export async function readAllowanceHoldings(
  main: Address,
  read: DiscoveryRead,
): Promise<WalletBalances | null> {
  const allowances = await ownAllowances(main, read);
  if (allowances.length === 0) return null;
  const addresses = allowances.flatMap(({ wallet, tokenAccounts }) => [wallet, ...tokenAccounts]);
  const { accounts } = await read(addresses);
  if (accounts.length !== addresses.length) {
    throw new AllowancesUnknown('An allowance balance read was short.');
  }
  const held = allowances.flatMap((allowance, index) => {
    const from = index * ACCOUNTS_EACH;
    const money = heldBy(allowance, accounts.slice(from, from + ACCOUNTS_EACH));
    return money === null ? [] : [money];
  });
  if (held.length === 0) return null;
  return {
    lamports: held.reduce((sum, each) => sum + each.lamports, 0n),
    tokenAccounts: held.flatMap((each) => each.tokenAccounts),
  };
}
