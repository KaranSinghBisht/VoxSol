import 'server-only';
import type { Address } from '@solana/kit';
import { readAllowanceHoldings } from '@/features/allowance/server/allowance-holdings';
import { createServerChain } from '@/features/chain/server/server-chain';
import { describeError } from '@/observability/error-detail';
import { logServerError, type ServerLog } from '@/observability/server-log';
import type { UserBalances, WalletBalances } from '../holdings';
import { fetchWalletBalances } from './helius';
import { UPSTREAM_TIMEOUT_MS } from './upstream';

/** The two reads, over Helius or a stand-in in tests. */
export interface BalanceReads {
  readonly wallet: (address: Address, heliusApiKey: string) => Promise<WalletBalances>;
  /** What the user's AI allowances hold together, or null when there is nothing in one. */
  readonly allowance: (address: Address, heliusApiKey: string) => Promise<WalletBalances | null>;
}

const LIVE_READS: BalanceReads = {
  wallet: (address, apiKey) => fetchWalletBalances(address, { apiKey }),
  allowance: (address, apiKey) => {
    // The wallet's own reads give up after as long, so the answer never waits on this one alone.
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    const { observation } = createServerChain({ apiKey, signal });
    return readAllowanceHoldings(address, (addresses) => observation.getAccounts(addresses));
  },
};

/** The allowance's money. A read that fails is said to have failed, never read as nothing there. */
async function allowanceMoney(
  address: Address,
  apiKey: string,
  reads: BalanceReads,
  log: ServerLog,
): Promise<UserBalances['allowance']> {
  try {
    return await reads.allowance(address, apiKey);
  } catch (error) {
    log('portfolio.allowance_unavailable', { error: describeError(error) });
    return 'unavailable';
  }
}

/**
 * What a user has: their wallet's balances and, beside them, what their AI
 * allowance holds. Read together and kept together (sources.ts), so money
 * moved from one to the other is never missing from the total or in it
 * twice. The answer can't do without the wallet's balances, so their failure
 * is its failure. The allowance's leaves the wallet's to show.
 */
export async function readUserBalances(
  address: Address,
  heliusApiKey: string,
  reads: BalanceReads = LIVE_READS,
  log: ServerLog = logServerError,
): Promise<UserBalances> {
  const [wallet, allowance] = await Promise.all([
    reads.wallet(address, heliusApiKey),
    allowanceMoney(address, heliusApiKey, reads, log),
  ]);
  return { wallet, allowance };
}
