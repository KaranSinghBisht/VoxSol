import type { BrowserChain } from '@/features/chain/browser-chain';
import {
  otherVersion,
  WALLET_SIGNATURES_LIMIT,
  type WalletSignature,
} from '@/features/chain/swap-reads';
import { chainVerdict, type ChainVerdict } from '@/features/send/send-follow-view';
import { carriesSignature } from './landed';
import type { FollowTarget } from './swap-state';

/**
 * What this browser's own RPC says about a signed swap (README, "After the
 * signature"). Two ways, by who pays the transaction's fee, which the
 * browser read from the transaction itself:
 *
 * - The wallet pays: its own signature is the transaction's ID, and sends'
 *   rules apply unchanged (features/send/send-follow-view.ts).
 * - Jupiter's gas sponsor or a market maker pays: the ID is theirs, known
 *   only if /execute answered. The transaction is found as the one among
 *   the wallet's own finalized transactions carrying the wallet's
 *   signature (the server's named ID read first, as a lead), listed page by
 *   page back to the slot the swap was checked at, skipping everything at
 *   or past the slot where the bound was first seen passed. Found: swapped
 *   or failed. Past the bound, with the window listed and read to its end
 *   and none found: "never landed" only inside the endpoint's measured
 *   address-history window (endpoints.ts, RPC_ADDRESS_HISTORY_BLOCKS: none
 *   measured yet), otherwise "couldn't confirm".
 */

export type SwapChainReads = Pick<
  BrowserChain,
  | 'getSignatureStatus'
  | 'getFinalizedPoint'
  | 'historyWindow'
  | 'walletSignatures'
  | 'finalizedTransaction'
  | 'addressHistoryWindow'
>;

/** Full transactions read per reading, at most: the rest wait for the next one. */
export const READS_PER_TICK = 5;
/** Listing pages per reading, at most; a window past this waits too. */
export const PAGES_PER_TICK = 4;

export interface SwapReading {
  readonly verdict: ChainVerdict;
  /** The transaction's ID once found. */
  readonly transactionId: string | null;
}

const UNDECIDED: SwapReading = { verdict: 'undecided', transactionId: null };

export interface Search {
  readonly wallet: string;
  readonly signature: string;
  readonly hint: string | null;
  /** Finalized transactions already read and not this one: never read again. */
  readonly examined: Set<string>;
  /** The finalized slot at which the bound was first seen passed: entries from it on are skipped. */
  readonly passed: { slot: bigint | null };
}

interface Listing {
  readonly entries: readonly string[];
  /** The whole window was listed, back to the slot the swap was checked at. */
  readonly complete: boolean;
  readonly source: string;
}

async function found(
  chain: SwapChainReads,
  search: Search,
  id: string,
): Promise<SwapReading | null> {
  const read = await chain.finalizedTransaction(id);
  // Unread (a failed or malformed read, an unknown version, or none yet): it waits.
  if (!read.ok || read.value.value === null) return null;
  const transaction = read.value.value;
  // Another version than the swap's own (version 0, as issued) is never it.
  if (
    otherVersion(transaction) ||
    !carriesSignature(transaction, search.wallet, search.signature)
  ) {
    search.examined.add(id);
    return null;
  }
  const verdict = transaction.meta.err === null ? 'final' : 'landed_failed';
  return { verdict, transactionId: id };
}

/** Keeps the entries of one page inside the window; true once past its lower end. */
function keep(
  page: readonly WalletSignature[],
  search: Search,
  target: FollowTarget,
  out: string[],
) {
  for (const entry of page) {
    if (entry.slot < target.fromSlot) return true;
    if (search.passed.slot === null || entry.slot < search.passed.slot) out.push(entry.signature);
  }
  return false;
}

async function listWindow(
  chain: SwapChainReads,
  search: Search,
  target: FollowTarget,
  minContextSlot: bigint,
): Promise<Listing | null> {
  const entries: string[] = [];
  let before: string | null = null;
  for (let pages = 0; pages < PAGES_PER_TICK; pages += 1) {
    const listed = await chain.walletSignatures(search.wallet, minContextSlot, before);
    if (!listed.ok) return null;
    const page = listed.value.value;
    const source = listed.value.source;
    if (keep(page, search, target, entries)) return { entries, complete: true, source };
    const last = page.at(-1);
    if (last === undefined || page.length < WALLET_SIGNATURES_LIMIT) {
      return { entries, complete: true, source };
    }
    before = last.signature;
  }
  return { entries, complete: false, source: '' };
}

/** Not found anywhere in a complete window: never inside the measured window, else couldn't confirm. */
function absent(chain: SwapChainReads, target: FollowTarget, height: bigint, source: string) {
  const window = chain.addressHistoryWindow(source);
  const proven = window !== null && height <= target.lifeBound + window && target.ownSignature;
  return { verdict: proven ? 'never' : 'unconfirmable', transactionId: null } as const;
}

async function searchWallet(
  chain: SwapChainReads,
  search: Search,
  target: FollowTarget,
): Promise<SwapReading> {
  const point = await chain.getFinalizedPoint();
  if (!point.ok) return UNDECIDED;
  const past = point.value.value.height > target.lifeBound;
  if (past && search.passed.slot === null) search.passed.slot = point.value.contextSlot;
  const listing = await listWindow(chain, search, target, point.value.contextSlot);
  if (listing === null) return UNDECIDED;
  const unread = [...(search.hint === null ? [] : [search.hint]), ...listing.entries].filter(
    (id, index, all) => all.indexOf(id) === index && !search.examined.has(id),
  );
  for (const id of unread.slice(0, READS_PER_TICK)) {
    const reading = await found(chain, search, id);
    if (reading !== null) return reading;
  }
  if (!listing.complete || !past) return UNDECIDED;
  // Every listed entry read and found not to be it: one unread, or one the node couldn't serve, waits.
  const allRead = unread.every((id) => search.examined.has(id) || id === search.hint);
  return allRead ? absent(chain, target, point.value.value.height, listing.source) : UNDECIDED;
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
    const landed = verdict === 'final' || verdict === 'landed_failed';
    return { verdict, transactionId: landed ? search.signature : null };
  }
  return searchWallet(chain, search, target);
}
