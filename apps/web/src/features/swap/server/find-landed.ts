import 'server-only';
import { SERVER_SIGNATURES_LIMIT } from '@/features/chain/server/swap-server-chain';
import type { FinalizedTransaction, WalletSignature } from '@/features/chain/swap-reads';
import { carriesSignature } from '../landed';
import type { SwapChain } from './deps';
import { fromChain } from './result';

/**
 * Finding a swap whose fee someone else paid (Jupiter's gas sponsor or a
 * market maker) on the server's RPC: its ID is theirs and may never have
 * come back from /execute, so it is found among the wallet's own finalized
 * transactions as the one carrying the wallet's signature. Only the window
 * in which it could have landed is listed: from the proposal's creation
 * (by block time, with a margin) up to a slot past which the chain was
 * already beyond the transaction's life bound. Entries outside it are never
 * read, so transfers into the wallet before or after can't stall the search;
 * the ones inside are read a few at a time, and the caller keeps the place
 * between runs (migration 0013, swap_searches).
 */

/** Pages listed per search: past this the window is too crowded to list, and the search waits. */
export const MAX_PAGES = 10;
/** Transactions read in full per run: the rest wait for the next run, from where this one stopped. */
export const MAX_READS = 20;
/** How far before the proposal's creation the window starts: chain times drift. */
export const CUTOFF_MARGIN_S = 300n;

export interface Window {
  readonly wallet: string;
  readonly signature: string;
  /** Unix seconds: transactions older than this were before the plan. */
  readonly cutoff: bigint;
  /** Entries at or past this slot were after the bound passed; null lists up to now. */
  readonly upperSlot: bigint | null;
  /** The finalized point's slot: the node must be at least there. */
  readonly minContextSlot: bigint;
}

export function windowOf(
  wallet: string,
  signature: string,
  since: { readonly createdAt: Date; readonly minContextSlot: bigint },
  upperSlot: bigint | null,
): Window {
  const cutoff = BigInt(Math.floor(since.createdAt.getTime() / 1000)) - CUTOFF_MARGIN_S;
  return { wallet, signature, cutoff, upperSlot, minContextSlot: since.minContextSlot };
}

const before = (entry: WalletSignature, window: Window) =>
  entry.blockTime !== undefined && entry.blockTime !== null && entry.blockTime < window.cutoff;

/** The window's entries, newest first, or null when it doesn't fit in MAX_PAGES pages. */
export async function listWindow(
  chain: SwapChain,
  window: Window,
): Promise<WalletSignature[] | null> {
  const listed: WalletSignature[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const page: { before: string | null; minContextSlot: bigint } = {
      before: cursor,
      minContextSlot: window.minContextSlot,
    };
    const entries: readonly WalletSignature[] = await fromChain(() =>
      chain.walletSignatures(window.wallet, page),
    );
    for (const entry of entries) {
      if (before(entry, window)) return listed;
      if (window.upperSlot === null || entry.slot < window.upperSlot) listed.push(entry);
    }
    const last: WalletSignature | undefined = entries.at(-1);
    if (last === undefined || entries.length < SERVER_SIGNATURES_LIMIT) return listed;
    cursor = last.signature;
  }
  return null;
}

export type Scan =
  | { readonly kind: 'found'; readonly transaction: FinalizedTransaction }
  /** Read up to `next`; `stuck` when a listed transaction couldn't be read, so the search waits there. */
  | { readonly kind: 'read'; readonly next: number; readonly stuck: boolean };

/** Reads `entries` from `from`, at most MAX_READS, for the one carrying the wallet's signature. */
export async function scanEntries(
  chain: SwapChain,
  window: Window,
  entries: readonly WalletSignature[],
  from: number,
): Promise<Scan> {
  const end = Math.min(entries.length, from + MAX_READS);
  for (let index = from; index < end; index += 1) {
    const entry = entries[index];
    if (entry === undefined) break;
    const transaction = await fromChain(() => chain.finalizedTransaction(entry.signature));
    if (transaction === null) return { kind: 'read', next: index, stuck: true };
    if (carriesSignature(transaction, window.wallet, window.signature)) {
      return { kind: 'found', transaction };
    }
  }
  return { kind: 'read', next: end, stuck: false };
}
