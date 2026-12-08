import type { BrowserChain } from '@/features/chain/browser-chain';
import { chainVerdict, type ChainVerdict } from '@/features/send/send-follow-view';
import { carriesSignature } from './landed';
import type { FollowTarget } from './swap-state';

/**
 * What this browser's own RPC says about a signed swap (README, "After the
 * signature"). Two ways, by who pays the transaction's fee, which the
 * browser read from the transaction itself:
 *
 * - The wallet pays: its own signature is the transaction's ID, and sends'
 *   rules apply unchanged (features/send/send-follow-view.ts): finalized is
 *   swapped or failed; "not found" proves "never landed" only past the life
 *   bound, from a node not behind, inside its history window, for a
 *   signature this browser made.
 * - Jupiter's gas sponsor or a market maker pays: the ID is theirs, known
 *   only if /execute answered. The transaction is found as the one among
 *   the wallet's own finalized transactions that carries the wallet's
 *   signature (the server's named ID is read first, as a lead). Found:
 *   swapped or failed. Never found: past the life bound it is "couldn't
 *   confirm", never "nothing left your wallet": the history window this
 *   browser's RPC keeps for getSignaturesForAddress has not been measured,
 *   so "not found" there proves nothing.
 */

export type SwapChainReads = Pick<
  BrowserChain,
  | 'getSignatureStatus'
  | 'getFinalizedPoint'
  | 'historyWindow'
  | 'walletSignatures'
  | 'finalizedTransaction'
>;

/** Full transactions read per reading, at most: the rest wait for the next one. */
export const READS_PER_TICK = 5;

export interface SwapReading {
  readonly verdict: ChainVerdict;
  /** The transaction's ID once found. */
  readonly transactionId: string | null;
}

const UNDECIDED: SwapReading = { verdict: 'undecided', transactionId: null };

interface Search {
  readonly wallet: string;
  readonly signature: string;
  readonly hint: string | null;
  /** Finalized transactions already read and not this one: never read again. */
  readonly examined: Set<string>;
}

async function found(
  chain: SwapChainReads,
  search: Search,
  id: string,
): Promise<SwapReading | null> {
  const read = await chain.finalizedTransaction(id);
  if (!read.ok || read.value.value === null) return null;
  const transaction = read.value.value;
  if (!carriesSignature(transaction, search.wallet, search.signature)) {
    search.examined.add(id);
    return null;
  }
  const verdict = transaction.meta.err === null ? 'final' : 'landed_failed';
  return { verdict, transactionId: id };
}

async function searchWallet(
  chain: SwapChainReads,
  search: Search,
  target: FollowTarget,
): Promise<SwapReading> {
  const point = await chain.getFinalizedPoint();
  if (!point.ok) return UNDECIDED;
  const listed = await chain.walletSignatures(search.wallet, point.value.contextSlot);
  if (!listed.ok) return UNDECIDED;
  const fresh = listed.value.value.map((entry) => entry.signature);
  const candidates = [...(search.hint === null ? [] : [search.hint]), ...fresh]
    .filter((id, index, all) => all.indexOf(id) === index && !search.examined.has(id))
    .slice(0, READS_PER_TICK);
  for (const id of candidates) {
    const reading = await found(chain, search, id);
    if (reading !== null) return reading;
  }
  if (candidates.length === READS_PER_TICK) return UNDECIDED;
  return point.value.value.height > target.lifeBound
    ? { verdict: 'unconfirmable', transactionId: null }
    : UNDECIDED;
}

/** One reading of where a signed swap stands, on this browser's own RPC. */
export async function swapVerdict(
  chain: SwapChainReads,
  search: Search,
  target: FollowTarget,
): Promise<SwapReading> {
  if (target.walletPays) {
    const verdict = await chainVerdict(
      chain,
      search.signature,
      target.lifeBound,
      target.ownSignature,
    );
    return {
      verdict,
      transactionId: verdict === 'final' || verdict === 'landed_failed' ? search.signature : null,
    };
  }
  return searchWallet(chain, search, target);
}
