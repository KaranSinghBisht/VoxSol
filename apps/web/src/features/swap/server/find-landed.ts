import 'server-only';
import { SERVER_SIGNATURES_LIMIT } from '@/features/chain/server/swap-server-chain';
import {
  otherVersion,
  type FinalizedTransaction,
  type WalletSignature,
} from '@/features/chain/swap-reads';
import { carriesSignature } from '../landed';
import type { SwapChain } from './deps';
import { fromChain } from './result';

/**
 * Finding a swap whose fee someone else paid (Jupiter's gas sponsor or a
 * market maker) on the server's RPC: its ID is theirs and may never have
 * come back from /execute, so it is found among the wallet's own finalized
 * transactions as the one carrying the wallet's signature. Only the window
 * in which it could have landed is read: from the proposal's creation
 * (by block time, with a margin) up to a slot past which the chain was
 * already beyond the transaction's life bound. Entries outside it are never
 * read, so transfers into the wallet before or after can't stall the search;
 * the ones inside are read a few at a time, oldest first. The caller keeps
 * the place between runs (migration 0014, swap_searches): where the listing
 * past the window's upper end got to, and how much of the window was read.
 */

/** Pages listed per run: past the window's upper end, the next run goes on from there. */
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

const beforePlan = (entry: WalletSignature, window: Window) =>
  entry.blockTime !== undefined && entry.blockTime !== null && entry.blockTime < window.cutoff;

const inWindow = (entry: WalletSignature, window: Window) =>
  window.upperSlot === null || entry.slot < window.upperSlot;

/** Where a walk through the window stopped, and so where the next one starts. */
export interface WalkPlace {
  /**
   * The oldest transaction listed past the window's upper end (newest
   * first), so the next run lists from just before it; null from the newest.
   */
  readonly before: string | null;
  /** How many transactions inside the window it has read, oldest first. */
  readonly examined: number;
}

export type Walk =
  | { readonly kind: 'found'; readonly transaction: FinalizedTransaction }
  /** The window read to its lower end: every transaction in it read, and none the swap. */
  | { readonly kind: 'end' }
  /** Out of reads or pages, or `stuck` on a transaction the node couldn't serve: resume at `place`. */
  | { readonly kind: 'paused'; readonly place: WalkPlace; readonly stuck: boolean };

interface Listing {
  /** Where the transactions past the window's upper end stop, as far as listed. */
  readonly cursor: string | null;
  /** The window's transactions newest first, or null when this run's pages ran out first. */
  readonly entries: WalletSignature[] | null;
}

/**
 * Lists from just before `cursor`, newest first: pages past the
 * transactions at or after the window's upper slot (moving the cursor),
 * then collects the window down to its lower end (a transaction from before
 * the plan, or the end of the listing), at most MAX_PAGES pages a run.
 */
async function listFrom(chain: SwapChain, window: Window, cursor: string | null): Promise<Listing> {
  const listed: WalletSignature[] = [];
  let skipped = cursor;
  let before = cursor;
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const page = { before, minContextSlot: window.minContextSlot };
    const entries: readonly WalletSignature[] = await fromChain(() =>
      chain.walletSignatures(window.wallet, page),
    );
    for (const entry of entries) {
      if (beforePlan(entry, window)) return { cursor: skipped, entries: listed };
      if (inWindow(entry, window)) listed.push(entry);
      else if (listed.length === 0) skipped = entry.signature;
    }
    const last: WalletSignature | undefined = entries.at(-1);
    if (last === undefined || entries.length < SERVER_SIGNATURES_LIMIT) {
      return { cursor: skipped, entries: listed };
    }
    before = last.signature;
  }
  return { cursor: skipped, entries: null };
}

type Scan =
  | { readonly kind: 'found'; readonly transaction: FinalizedTransaction }
  | { readonly kind: 'read'; readonly next: number }
  /** A listed transaction the node couldn't serve: never passed unread, so it waits there. */
  | { readonly kind: 'stuck'; readonly at: number };

/** Reads `entries` from `from`, at most MAX_READS, for the one carrying the wallet's signature. */
async function scanEntries(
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
    if (transaction === null) return { kind: 'stuck', at: index };
    // Another version than the swap's own (version 0, as issued) is never it: read on.
    if (otherVersion(transaction)) continue;
    if (carriesSignature(transaction, window.wallet, window.signature)) {
      return { kind: 'found', transaction };
    }
  }
  return { kind: 'read', next: end };
}

/**
 * One run of the search: lists past what came after the window (from the
 * kept cursor), lists the window, and reads it oldest first from where the
 * last run stopped, the swap being likeliest near the plan. Any number of
 * later transactions only takes more runs; a window longer than MAX_PAGES
 * pages waits.
 */
export async function walkWindow(chain: SwapChain, window: Window, from: WalkPlace): Promise<Walk> {
  const listing = await listFrom(chain, window, from.before);
  const place = { before: listing.cursor, examined: from.examined };
  if (listing.entries === null) return { kind: 'paused', place, stuck: false };
  const oldestFirst = listing.entries.reverse();
  const scan = await scanEntries(chain, window, oldestFirst, from.examined);
  switch (scan.kind) {
    case 'found':
      return scan;
    case 'stuck':
      return { kind: 'paused', place: { ...place, examined: scan.at }, stuck: true };
    case 'read':
      if (scan.next >= oldestFirst.length) return { kind: 'end' };
      return { kind: 'paused', place: { ...place, examined: scan.next }, stuck: false };
  }
}
