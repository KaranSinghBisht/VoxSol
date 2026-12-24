import 'server-only';
import {
  ACTIVITY_LOOKUP_MAX,
  ledgerSignaturesAmong,
  listLedger,
  listOpenProposals,
  sendRecipients,
  type Db,
} from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { createServerChain } from '@/features/chain/server/server-chain';
import {
  signaturesForAddress,
  transactionForHistory,
} from '@/features/chain/server/server-history';
import { ServerRpcError } from '@/features/chain/server/server-rpc';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import type { ServerLog } from '@/observability/server-log';
import type { ActivityChain } from './chain-reads';
import type { ActivityStore } from './load-activity';

/**
 * Which of a page's signatures the ledger has. The lists can hold more than
 * one lookup takes (one read whole, because a single block fills it, holds a
 * thousand), so they are asked about in parts.
 */
async function signaturesInLedger(
  db: Db,
  userId: string,
  signatures: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  for (let from = 0; from < signatures.length; from += ACTIVITY_LOOKUP_MAX) {
    const part = signatures.slice(from, from + ACTIVITY_LOOKUP_MAX);
    found.push(...(await ledgerSignaturesAmong(db, userId, part)));
  }
  return found;
}

/** The wallet's signatures of the swaps on their way: posted, and not settled yet. */
async function submittedSwaps(db: Db, userId: string): Promise<string[]> {
  return (await listOpenProposals(db, userId)).flatMap((each) =>
    each.status === 'submitted' && each.intent.type === 'swap' && each.transactionSignature !== null
      ? [each.transactionSignature]
      : [],
  );
}

/** The user's rows over @voxsol/db, every read scoped to `userId`. */
export function dbActivityStore(db: Db, userId: string): ActivityStore {
  return {
    ledgerPage: (before, limit) => listLedger(db, userId, { limit, before }),
    ledgerSignaturesAmong: (signatures) => signaturesInLedger(db, userId, signatures),
    submittedSwaps: () => submittedSwaps(db, userId),
    sendRecipients: (proposalIds) => sendRecipients(db, userId, proposalIds),
  };
}

/** A chain with no usable key: every read fails, so the page shows the ledger alone. */
function unusableChain(): ActivityChain {
  const fail = () => Promise.reject(new ServerRpcError('unreachable', 'none'));
  return { accounts: fail, signatures: fail, transaction: fail };
}

/**
 * The server's RPC for one page: Helius with HELIUS_API_KEY in a header
 * (features/chain/server), every read stopped by `signal` (the request's,
 * and the page's chain deadline). Without a usable key nothing is asked,
 * and the problem is logged at most every 10 minutes per instance.
 */
export function liveActivityChain(
  env: EnvSource,
  signal: AbortSignal,
  log: ServerLog,
): ActivityChain {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) {
    reportConfigProblem(log, 'activity.helius_key_unusable', { helius: keys.helius });
    return unusableChain();
  }
  const options = { apiKey: keys.keys.helius, signal };
  const { observation } = createServerChain(options);
  return {
    accounts: (addresses) => observation.getAccounts(addresses),
    signatures: (account, page) => signaturesForAddress(options, account, page),
    transaction: (signature) => transactionForHistory(options, signature),
  };
}
