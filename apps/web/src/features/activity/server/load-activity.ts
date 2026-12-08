import 'server-only';
import type { Address } from '@solana/kit';
import type { LedgerEntry, SendRecipient } from '@voxsol/db';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import { otherOwnWallets } from '../between-wallets';
import type { ActivityResponse, ChainState } from '../contract';
import {
  readBuffers,
  readVerdicts,
  signaturesByAge,
  sourceAccounts,
  type ActivityChain,
  type ChainCaches,
} from './chain-reads';
import { chainPositions, encodeCursor, type LedgerPosition, type ListingCursor } from './cursor';
import { ledgerItemOf } from './ledger-entries';
import {
  mergeActivity,
  type ChainBuffers,
  type LedgerItem,
  type MergeResult,
  type SourceBuffer,
  type Verdict,
} from './merge';

/** Entries a page aims for (a slot begun is finished, so a page can hold a few more). */
export const PAGE_LIMIT = 20;

/** The user's rows the listing reads, scoped to the user (@voxsol/db, in live-deps.ts). */
export interface ActivityStore {
  ledgerPage(
    before: { readonly createdAt: Date; readonly id: string } | null,
    limit: number,
  ): Promise<LedgerEntry[]>;
  ledgerSignaturesAmong(signatures: readonly string[]): Promise<string[]>;
  sendRecipients(proposalIds: readonly string[]): Promise<SendRecipient[]>;
}

export interface LoadDeps {
  readonly store: ActivityStore;
  /** The chain's reads, already bound to the page's deadline. */
  readonly chain: ActivityChain;
  readonly caches: ChainCaches;
  readonly log: ServerLog;
}

async function readLedger(
  store: ActivityStore,
  position: LedgerPosition,
): Promise<SourceBuffer<LedgerItem>> {
  if (position === 'end') return { items: [], exhausted: true };
  const before =
    position === 'start' ? null : { createdAt: new Date(position.createdAt), id: position.id };
  const entries = await store.ledgerPage(before, PAGE_LIMIT);
  const sends = entries.flatMap((entry) =>
    entry.kind === 'send' && entry.proposalId !== null ? [entry.proposalId] : [],
  );
  const recipients = new Map(
    (await store.sendRecipients(sends)).map((each) => [each.proposalId, each.recipientAddress]),
  );
  const others = otherOwnWallets();
  return {
    items: entries.map((entry) => ledgerItemOf(entry, recipients, others)),
    exhausted: entries.length < PAGE_LIMIT,
  };
}

interface ChainPart {
  readonly buffers: ChainBuffers;
  readonly verdicts: ReadonlyMap<string, Verdict>;
}

/**
 * The chain's lists and verdicts for this page, or null when the chain
 * isn't read in this listing or its lists didn't come back: then the page
 * shows the ledger alone, and says so.
 */
async function readChain(wallet: Address, cursor: ListingCursor, deps: LoadDeps) {
  const positions = chainPositions(cursor);
  if (positions === null) return null;
  let buffers: ChainBuffers;
  try {
    buffers = await readBuffers(deps.chain, deps.caches, await sourceAccounts(wallet), positions);
  } catch (error) {
    deps.log('activity.chain_unavailable', { error: describeError(error) });
    return null;
  }
  const infos = signaturesByAge(buffers);
  const inLedger = new Set(await deps.store.ledgerSignaturesAmong(infos.map((i) => i.signature)));
  const request = { wallet, others: otherOwnWallets(), inLedger };
  const verdicts = await readVerdicts(deps.chain, deps.caches, infos, request);
  return { buffers, verdicts } satisfies ChainPart;
}

function chainStateOf(
  cursor: ListingCursor,
  part: ChainPart | null,
  merged: MergeResult,
): ChainState {
  if (merged.cut || cursor.chain === 'cut') return 'cut';
  if (part === null) return 'unavailable';
  return merged.stoppedUnread ? 'incomplete' : 'ok';
}

/** One page of the user's activity, from `cursor` on. */
export async function loadActivity(
  wallet: Address,
  cursor: ListingCursor,
  deps: LoadDeps,
): Promise<ActivityResponse> {
  const [ledger, part] = await Promise.all([
    readLedger(deps.store, cursor.ledger),
    readChain(wallet, cursor, deps),
  ]);
  const merged = mergeActivity({
    cursor,
    ledger,
    chain: part?.buffers ?? null,
    verdicts: part?.verdicts ?? new Map(),
    limit: PAGE_LIMIT,
  });
  return {
    entries: [...merged.entries],
    cursor: merged.cursor === null ? null : encodeCursor(merged.cursor),
    chain: chainStateOf(cursor, part, merged),
    otherTokensSkipped: merged.otherTokensSkipped,
    unreadableSkipped: merged.unreadableSkipped,
  };
}
