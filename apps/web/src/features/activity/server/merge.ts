import 'server-only';
import type { SignatureInfo } from '@/features/chain/server/server-history';
import type { ActivityEntry, EntryKind } from '../contract';
import {
  CHAIN_SOURCES,
  eachSource,
  isFinished,
  type ChainPosition,
  type ChainSource,
  type LedgerPosition,
  type ListingCursor,
} from './cursor';
import type { ChainLeg } from './receives';

/**
 * One page of the listing: VoxSol's ledger and the chain's signature lists
 * merged newest first. Pure: every read happened before (load-activity.ts).
 *
 * Each source is consumed only in its own order, from where the cursor left
 * it, so nothing is skipped or listed twice across pages. The chain's
 * lists (the wallet, its token accounts, the user's allowances) are taken a
 * whole slot at a time: one transaction can appear in several lists, and a
 * slot taken at once is listed once. A slot is taken only when every list still being
 * read shows an older entry after it, so it is complete. The merge stops
 * when it needs an entry not read yet, or a transaction it has no verdict
 * for; the cursor then points just there.
 */

export interface LedgerItem {
  readonly entry: ActivityEntry;
  readonly position: { readonly createdAt: string; readonly id: string };
  readonly atMs: number;
}

/** Items read from a source, after its position; `exhausted` when it has no more. */
export interface SourceBuffer<T> {
  readonly items: readonly T[];
  readonly exhausted: boolean;
}

export type ChainBuffers = Readonly<Record<ChainSource, SourceBuffer<SignatureInfo>>>;

/** What a chain transaction is to the listing: an entry to list, or a reason it isn't one. */
export type Verdict =
  | {
      readonly kind: 'list';
      readonly entryKind: Exclude<EntryKind, 'send' | 'swap'>;
      readonly legs: readonly ChainLeg[];
      readonly counterparty: string | null;
      readonly fee: bigint | null;
    }
  | {
      readonly kind: 'skip';
      readonly reason: 'ledger' | 'failed' | 'other_token' | 'unreadable' | 'nothing';
    };

export interface MergeInput {
  readonly cursor: ListingCursor;
  readonly ledger: SourceBuffer<LedgerItem>;
  /** Null when the chain isn't read on this page. */
  readonly chain: ChainBuffers | null;
  /** Verdicts by signature. A transaction without one stops the merge. */
  readonly verdicts: ReadonlyMap<string, Verdict>;
  readonly limit: number;
}

export interface MergeResult {
  readonly entries: readonly ActivityEntry[];
  /** Null once every source is finished. */
  readonly cursor: ListingCursor | null;
  /** Stopped at a transaction without a verdict: a read failed or the read budget ran out. */
  readonly stoppedUnread: boolean;
  /** A slot too large for a page was met: the chain is cut from this listing. */
  readonly cut: boolean;
  readonly otherTokensSkipped: number;
  readonly unreadableSkipped: number;
}

/** A slot of the chain's lists: how many of each list's next items are in it. */
interface Group {
  /** The block's time, to order by: 0 when the node has none. */
  readonly atMs: number;
  /** Whether the node gave the block a time at all. */
  readonly timed: boolean;
  readonly runs: Readonly<Record<ChainSource, number>>;
  readonly signatures: readonly string[];
}

type Next<T> =
  | { readonly kind: 'item'; readonly value: T }
  | { readonly kind: 'none' }
  | { readonly kind: 'wait' };

interface State {
  ledgerTaken: number;
  readonly chainTaken: Record<ChainSource, number>;
  chainActive: boolean;
  readonly entries: ActivityEntry[];
  stoppedUnread: boolean;
  cut: boolean;
  otherTokensSkipped: number;
  unreadableSkipped: number;
}

/** How many items from `from` on are in `slot`. */
function runIn(items: readonly SignatureInfo[], from: number, slot: bigint): number {
  let end = from;
  while (items[end]?.slot === slot) end += 1;
  return end - from;
}

/** The chain's next whole slot, or why there is none to take now. */
function nextGroup(chain: ChainBuffers, taken: Record<ChainSource, number>): Next<Group> | 'cut' {
  const heads = CHAIN_SOURCES.map((source) => chain[source].items[taken[source]]);
  if (CHAIN_SOURCES.some((source, i) => heads[i] === undefined && !chain[source].exhausted)) {
    return { kind: 'wait' };
  }
  const slots = heads.flatMap((head) => (head === undefined ? [] : [head.slot]));
  if (slots.length === 0) return { kind: 'none' };
  const slot = slots.reduce((a, b) => (b > a ? b : a));
  const runs = eachSource(() => 0);
  for (const source of CHAIN_SOURCES) {
    const { items, exhausted } = chain[source];
    const run = runIn(items, taken[source], slot);
    runs[source] = run;
    // The slot may go on past what was read: wait for the next page, unless
    // this page read nothing else from the list, which no page can do better.
    if (run > 0 && !exhausted && items[taken[source] + run] === undefined) {
      return taken[source] === 0 ? 'cut' : { kind: 'wait' };
    }
  }
  return { kind: 'item', value: groupOf(chain, taken, runs) };
}

function groupOf(
  chain: ChainBuffers,
  taken: Record<ChainSource, number>,
  runs: Readonly<Record<ChainSource, number>>,
): Group {
  const members = CHAIN_SOURCES.flatMap((source) =>
    chain[source].items.slice(taken[source], taken[source] + runs[source]),
  );
  const time = members.find((member) => member.blockTime !== null)?.blockTime ?? null;
  const signatures = [...new Set(members.map((member) => member.signature))];
  return { atMs: Number(time ?? 0n) * 1000, timed: time !== null, runs, signatures };
}

function chainEntry(signature: string, group: Group, verdict: Verdict): ActivityEntry | null {
  if (verdict.kind !== 'list') return null;
  return {
    source: 'chain',
    signature,
    kind: verdict.entryKind,
    status: 'finalized',
    failure: null,
    at: group.timed ? new Date(group.atMs).toISOString() : null,
    legs: verdict.legs.map((leg) => ({
      direction: leg.direction,
      token: leg.token,
      amount: leg.amount.toString(),
      valueThen: null,
    })),
    currency: null,
    feeLamports: verdict.fee === null ? null : verdict.fee.toString(),
    counterparty: verdict.counterparty,
  };
}

/** Takes a whole slot, if every transaction in it has a verdict. */
function takeGroup(input: MergeInput, state: State, group: Group): boolean {
  const verdicts = group.signatures.map((signature) => input.verdicts.get(signature));
  if (verdicts.some((verdict) => verdict === undefined)) {
    state.stoppedUnread = true;
    return false;
  }
  for (const source of CHAIN_SOURCES) state.chainTaken[source] += group.runs[source];
  group.signatures.forEach((signature, index) => {
    const verdict = verdicts[index];
    if (verdict === undefined) return;
    if (verdict.kind === 'skip' && verdict.reason === 'other_token') state.otherTokensSkipped += 1;
    if (verdict.kind === 'skip' && verdict.reason === 'unreadable') state.unreadableSkipped += 1;
    const entry = chainEntry(signature, group, verdict);
    if (entry !== null) state.entries.push(entry);
  });
  return true;
}

/** One step: take the newer of the ledger's next entry and the chain's next slot. */
function step(input: MergeInput, state: State): boolean {
  const { items, exhausted } = input.ledger;
  const head = items[state.ledgerTaken];
  const ledger: Next<LedgerItem> =
    head !== undefined
      ? { kind: 'item', value: head }
      : exhausted
        ? { kind: 'none' }
        : { kind: 'wait' };
  const chain =
    state.chainActive && input.chain !== null
      ? nextGroup(input.chain, state.chainTaken)
      : { kind: 'none' as const };
  if (chain === 'cut') {
    state.chainActive = false;
    state.cut = true;
    return true;
  }
  if (ledger.kind === 'wait' || chain.kind === 'wait') return false;
  if (ledger.kind === 'none' && chain.kind === 'none') return false;
  // At the same moment the chain's slot goes first.
  if (ledger.kind === 'item' && (chain.kind === 'none' || ledger.value.atMs > chain.value.atMs)) {
    state.entries.push(ledger.value.entry);
    state.ledgerTaken += 1;
    return true;
  }
  return chain.kind === 'item' && takeGroup(input, state, chain.value);
}

function ledgerAfter(input: MergeInput, taken: number): LedgerPosition {
  const { items, exhausted } = input.ledger;
  if (taken === items.length && exhausted) return 'end';
  return items[taken - 1]?.position ?? input.cursor.ledger;
}

function chainAfter(
  buffer: SourceBuffer<SignatureInfo>,
  taken: number,
  was: ChainPosition,
): ChainPosition {
  if (taken === buffer.items.length && buffer.exhausted) return 'end';
  const last = buffer.items[taken - 1];
  return last === undefined ? was : { after: last.signature };
}

function cursorAfter(input: MergeInput, state: State): ListingCursor {
  const { allowances, chain: was } = input.cursor;
  const ledger = ledgerAfter(input, state.ledgerTaken);
  if (state.cut) return { ledger, chain: 'cut', allowances };
  if (typeof was === 'string') return { ledger, chain: was, allowances };
  const chain = input.chain;
  if (chain === null) return { ledger, chain: 'unavailable', allowances };
  const positions = eachSource((source) =>
    chainAfter(chain[source], state.chainTaken[source], was[source]),
  );
  return { ledger, chain: positions, allowances };
}

/** Merges one page: at most `limit` entries, plus the rest of a slot already begun. */
export function mergeActivity(input: MergeInput): MergeResult {
  const state: State = {
    ledgerTaken: 0,
    chainTaken: eachSource(() => 0),
    chainActive: input.chain !== null,
    entries: [],
    stoppedUnread: false,
    cut: false,
    otherTokensSkipped: 0,
    unreadableSkipped: 0,
  };
  while (state.entries.length < input.limit && step(input, state)) {
    // Each step takes one ledger entry or one slot, or stops.
  }
  const cursor = cursorAfter(input, state);
  return {
    entries: state.entries,
    cursor: isFinished(cursor) ? null : cursor,
    stoppedUnread: state.stoppedUnread,
    cut: state.cut,
    otherTokensSkipped: state.otherTokensSkipped,
    unreadableSkipped: state.unreadableSkipped,
  };
}
