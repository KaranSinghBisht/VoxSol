import 'server-only';
import { WALLET_SIGNATURES_LIMIT, type FinalizedTransaction } from '@/features/chain/swap-reads';
import { carriesSignature } from '../landed';
import type { SwapChain } from './deps';
import { fromChain } from './result';

/**
 * Finding a swap's transaction on the server's RPC by the wallet's own
 * signature. When the wallet pays the fee, that signature is the
 * transaction's ID and its status says where it stands. When Jupiter's gas
 * sponsor or a market maker pays, the ID is theirs and may never have come
 * back from /execute: the transaction is then found among the wallet's own
 * finalized transactions since the proposal was made, as the one carrying
 * the wallet's signature. Helius serves this history from its archive.
 */

/** Wallet listings read per search: pages of the node's limit, newest first. */
export const MAX_PAGES = 4;
/** Transactions read in full per search: past this the search can't decide, and says so. */
export const MAX_READS = 20;
/** How far before the proposal's creation the listing must reach: chain times drift. */
export const CUTOFF_MARGIN_S = 300n;

export type Search =
  | { readonly kind: 'found'; readonly transaction: FinalizedTransaction }
  | { readonly kind: 'not_found' }
  /** The listing didn't reach back to the proposal, or too many transactions to read. */
  | { readonly kind: 'incomplete' };

interface Scan {
  readonly wallet: string;
  readonly signature: string;
  /** Unix seconds: transactions older than this can't be the swap. */
  readonly cutoff: bigint;
  readonly minContextSlot: bigint;
}

/** One page: a match, the next page's `before`, or the end. */
async function page(
  chain: SwapChain,
  scan: Scan,
  before: string | null,
  reads: { left: number },
): Promise<Search | { kind: 'next'; before: string }> {
  const asked = { before, minContextSlot: scan.minContextSlot };
  const listed = await fromChain(() => chain.walletSignatures(scan.wallet, asked));
  for (const entry of listed) {
    if (
      entry.blockTime !== undefined &&
      entry.blockTime !== null &&
      entry.blockTime < scan.cutoff
    ) {
      return { kind: 'not_found' };
    }
    if (reads.left <= 0) return { kind: 'incomplete' };
    reads.left -= 1;
    const transaction = await fromChain(() => chain.finalizedTransaction(entry.signature));
    if (transaction !== null && carriesSignature(transaction, scan.wallet, scan.signature)) {
      return { kind: 'found', transaction };
    }
  }
  const last = listed.at(-1);
  // A short page is the end of the wallet's history on this node.
  if (last === undefined || listed.length < WALLET_SIGNATURES_LIMIT) return { kind: 'not_found' };
  return { kind: 'next', before: last.signature };
}

/**
 * The finalized transaction carrying the wallet's signature, listed from a
 * node at least at `minContextSlot` and back to the proposal's creation;
 * `incomplete` when it can't say within MAX_PAGES and MAX_READS.
 */
export async function searchWallet(
  chain: SwapChain,
  wallet: string,
  signature: string,
  since: { readonly createdAt: Date; readonly minContextSlot: bigint },
): Promise<Search> {
  const cutoff = BigInt(Math.floor(since.createdAt.getTime() / 1000)) - CUTOFF_MARGIN_S;
  const scan = { wallet, signature, cutoff, minContextSlot: since.minContextSlot };
  const reads = { left: MAX_READS };
  let before: string | null = null;
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const result = await page(chain, scan, before, reads);
    if (result.kind !== 'next') return result;
    before = result.before;
  }
  return { kind: 'incomplete' };
}
