import type { Address } from '@solana/kit';
import { discoverAllowances } from '@voxsol/allowance';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { readBalances } from '../balances';
import type { ExitFacts } from '../gate/types';
import { balancesRead, discoveryRead } from './chain-reads';

/** The user's allowance, read again, for Stop or Move home. A missing account is not invented. */
export async function exitFacts(
  chain: BrowserChain,
  wallet: Address,
  config: Address | null,
): Promise<ExitFacts | null> {
  const discovery = await discoverAllowances(wallet, discoveryRead(chain));
  if (!discovery.ok) return null;
  const account = discovery.accounts.find(
    (item) => item.kind === 'ours' && (config === null || item.config === config),
  );
  if (account === undefined || account.kind !== 'ours') return null;
  const balances = await readBalances(account.config, wallet, balancesRead(chain));
  return { account, balances: balances.ok ? balances.balances : null, session: wallet };
}
