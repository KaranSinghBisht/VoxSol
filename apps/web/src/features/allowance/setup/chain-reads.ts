import type { Address } from '@solana/kit';
import { getTokenSize } from '@solana-program/token';
import type { DiscoveryRead } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { BalancesRead } from '../balances';

export async function oneAccount(
  chain: BrowserChain,
  account: Address,
): Promise<RawAccount | null> {
  const read = await chain.getAccountInfo(account);
  if (!read.ok) throw new Error('The account could not be read.');
  return read.value.value;
}

export function discoveryRead(chain: BrowserChain): DiscoveryRead {
  return async (addresses) => {
    const snap = await chain.check.rpc.getAccounts(addresses);
    return { slot: snap.slot, accounts: snap.accounts };
  };
}

export function balancesRead(chain: BrowserChain): BalancesRead {
  return {
    account: (account) => oneAccount(chain, account),
    accounts: async (addresses) => {
      const snap = await chain.check.rpc.getAccounts(addresses);
      return { slot: snap.slot, accounts: snap.accounts };
    },
    rentExemption: async (dataLength) => {
      const rent = await chain.getMinimumBalanceForRentExemption(dataLength);
      if (!rent.ok) throw new Error('Rent could not be read.');
      return rent.value;
    },
  };
}

/**
 * Rents the amount field keeps back before the allowance exists: an empty
 * wallet, three token accounts, and the finished config. `configBytes` is
 * that account's length, taken from the plan. The connection prices each
 * length. The rent stays with the account.
 */
export async function knownRents(
  chain: Pick<BrowserChain, 'getMinimumBalanceForRentExemption'>,
  configBytes: number,
): Promise<bigint | null> {
  const wallet = await chain.getMinimumBalanceForRentExemption(0);
  const token = await chain.getMinimumBalanceForRentExemption(getTokenSize());
  const config = await chain.getMinimumBalanceForRentExemption(configBytes);
  if (!wallet.ok || !token.ok || !config.ok) return null;
  return wallet.value + token.value * 3n + config.value;
}
