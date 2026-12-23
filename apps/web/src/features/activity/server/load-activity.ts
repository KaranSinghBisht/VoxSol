import 'server-only';
import type { Address } from '@solana/kit';
import type { LedgerEntry, SendRecipient } from '@voxsol/db';
import { ownAllowances } from '@/features/allowance/server/own-allowances';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import type { ActivityResponse, ChainState } from '../contract';
import {
  readBuffers,
  readVerdicts,
  signaturesByAge,
  type ActivityChain,
  type ChainCaches,
  type VerdictsRead,
} from './chain-reads';
import { chainPositions, encodeCursor, type LedgerPosition, type ListingCursor } from './cursor';
import { ledgerItemOf } from './ledger-entries';
import {
  mergeActivity,
  type ChainBuffers,
  type LedgerItem,
  type MergeResult,
  type SourceBuffer,
} from './merge';
import { accountsForPage, type OwnAccounts } from './own-accounts';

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

/**
 * The user's accounts, or null when the chain couldn't say which allowances
 * there are: then nothing is read from it, since a move into an allowance
 * would be listed as money that left the user.
 */
async function ownAccounts(
  wallet: Address,
  cursor: ListingCursor,
  deps: LoadDeps,
): Promise<OwnAccounts | null> {
  const look = () =>
    deps.caches.allowances(wallet, () => ownAllowances(wallet, deps.chain.accounts));
  try {
    return await accountsForPage(wallet, cursor, look);
  } catch (error) {
    deps.log('activity.chain_unavailable', { error: describeError(error) });
    return null;
  }
}

async function readLedger(
  store: ActivityStore,
  position: LedgerPosition,
  own: Promise<OwnAccounts | null>,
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
  const allowances = new Set<string>((await own)?.allowances.map(({ wallet }) => wallet));
  return {
    items: entries.map((entry) => ledgerItemOf(entry, recipients, allowances)),
    exhausted: entries.length < PAGE_LIMIT,
  };
}

interface ChainPart extends VerdictsRead {
  readonly buffers: ChainBuffers;
}

/**
 * The chain's lists and verdicts for this page, or null when the chain
 * isn't read in this listing or its lists didn't come back: then the page
 * shows the ledger alone, and says so.
 */
async function readChain(own: OwnAccounts | null, cursor: ListingCursor, deps: LoadDeps) {
  const positions = chainPositions(cursor);
  if (positions === null || own === null) return null;
  let buffers: ChainBuffers;
  try {
    buffers = await readBuffers(deps.chain, deps.caches, own.lists, positions);
  } catch (error) {
    deps.log('activity.chain_unavailable', { error: describeError(error) });
    return null;
  }
  const infos = signaturesByAge(buffers);
  const inLedger = new Set(await deps.store.ledgerSignaturesAmong(infos.map((i) => i.signature)));
  const read = await readVerdicts(deps.chain, deps.caches, infos, { own, inLedger });
  return { buffers, ...read } satisfies ChainPart;
}

function chainStateOf(
  cursor: ListingCursor,
  part: ChainPart | null,
  merged: MergeResult,
): ChainState {
  if (merged.cut || cursor.chain === 'cut') return 'cut';
  if (part === null) return 'unavailable';
  // A page that stops because it has read its share is whole: "More" goes on from there.
  return merged.stoppedUnread && part.failed ? 'incomplete' : 'ok';
}

/** One page of the user's activity, from `start` on. */
export async function loadActivity(
  wallet: Address,
  start: ListingCursor,
  deps: LoadDeps,
): Promise<ActivityResponse> {
  const looking = ownAccounts(wallet, start, deps);
  const [own, ledger, part] = await Promise.all([
    looking,
    readLedger(deps.store, start.ledger, looking),
    looking.then((accounts) => readChain(accounts, start, deps)),
  ]);
  const cursor = { ...start, allowances: own?.allowances.map(({ n }) => n) ?? null };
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
