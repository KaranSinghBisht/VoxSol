import type { Address } from '@solana/kit';
import { discoverAllowances } from '@voxsol/allowance';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { hasSpendableFunds, readBalances } from '../balances';
import { allowanceJournal } from '../gate/journal';
import type { ExitFacts } from '../gate/types';
import { startedHere } from '../started-here';
import { balancesRead, discoveryRead } from './chain-reads';

/** The user's allowance at this address, read again, for Stop or Move home. A missing account is not invented. */
export async function exitFacts(
  chain: BrowserChain,
  wallet: Address,
  config: Address,
): Promise<ExitFacts | null> {
  const discovery = await discoverAllowances(wallet, discoveryRead(chain));
  if (!discovery.ok) return null;
  const account = discovery.accounts.find((item) => item.config === config);
  if (account === undefined || account.kind !== 'ours') return null;
  const balances = await readBalances(account.config, wallet, balancesRead(chain));
  return { account, balances: balances.ok ? balances.balances : null, session: wallet };
}

/**
 * After a reload there is no draft to say which allowance stopped halfway.
 * It is the one this browser started that still has a permission or money in
 * it: an allowance's address stays the user's for good, so an older, empty
 * one can come first. Null when there is none, `unread` when that can't be told.
 */
export async function leavingConfig(
  chain: BrowserChain,
  userId: string,
  wallet: Address,
): Promise<Address | null | 'unread'> {
  const started = await startedHere(userId, () => allowanceJournal().get(userId));
  const discovery = await discoverAllowances(wallet, discoveryRead(chain));
  if (started === 'failed' || !discovery.ok) return 'unread';
  for (const account of discovery.accounts) {
    if (account.kind !== 'ours' || !started.includes(account.config)) continue;
    if (account.hasRoles) return account.config;
    const balances = await readBalances(account.config, wallet, balancesRead(chain));
    if (!balances.ok) return 'unread';
    if (hasSpendableFunds(balances.balances)) return account.config;
  }
  return null;
}
