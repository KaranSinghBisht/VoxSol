import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { ActivityAnswer } from './activity-api';
import type { ActivityEntry, ChainState } from './contract';

/** Notices about the chain that hold for the whole listing once any page raised them. */
export interface ChainNotices {
  /** The chain didn't answer: receives aren't listed from that page on. */
  readonly unavailable: boolean;
  /** Too much in one block: older receives can't be listed here. */
  readonly cut: boolean;
  /** The latest page stopped at a read that failed: "More" tries again. */
  readonly incomplete: boolean;
  readonly otherTokensSkipped: number;
  readonly unreadableSkipped: number;
}

/**
 * The list on screen:
 * - loading: the first page is on its way;
 * - failed: it didn't come (`slowDown` for too many requests);
 * - not_available: no database on this deployment yet;
 * - ready: the pages so far, the cursor for more, and how "More" went.
 */
export type ActivityList =
  | { readonly phase: 'loading' | 'not_available' | 'signed_out' }
  | { readonly phase: 'failed'; readonly slowDown: boolean }
  | ReadyList;

export interface ReadyList {
  readonly phase: 'ready';
  readonly entries: readonly ActivityEntry[];
  readonly cursor: string | null;
  readonly notices: ChainNotices;
  /** `expired`: the server no longer knows the cursor; only a refresh goes on. */
  readonly more: 'idle' | 'loading' | 'failed' | 'expired';
}

/**
 * The last list someone saw, for when they open the section again. The
 * signed-in view holds one for each person, above the section switch, so it
 * is gone with their session and never on the device's disk.
 */
export interface ActivityMemory {
  /** Whose it is: nobody else is ever shown it. */
  readonly userId: string;
  readonly last: () => ReadyList | null;
  readonly keep: (list: ActivityList) => void;
}

export function createActivityMemory(userId: string): ActivityMemory {
  let last: ReadyList | null = null;
  return {
    userId,
    last: () => last,
    keep: (list) => {
      last = list.phase === 'ready' ? list : null;
    },
  };
}

export const LOADING: ActivityList = { phase: 'loading' };

const NO_NOTICES: ChainNotices = {
  unavailable: false,
  cut: false,
  incomplete: false,
  otherTokensSkipped: 0,
  unreadableSkipped: 0,
};

function noticesAfter(
  before: ChainNotices,
  chain: ChainState,
  page: { readonly otherTokensSkipped: number; readonly unreadableSkipped: number },
): ChainNotices {
  return {
    unavailable: before.unavailable || chain === 'unavailable',
    cut: before.cut || chain === 'cut',
    incomplete: chain === 'incomplete',
    otherTokensSkipped: before.otherTokensSkipped + page.otherTokensSkipped,
    unreadableSkipped: before.unreadableSkipped + page.unreadableSkipped,
  };
}

function failure(outcome: ApiOutcome<never>): ActivityList {
  if (outcome.kind === 'signed-out') return { phase: 'signed_out' };
  return { phase: 'failed', slowDown: outcome.kind === 'unavailable' && outcome.rateLimited };
}

/** The list once the first page's answer came back. */
export function firstPage(outcome: ApiOutcome<ActivityAnswer>): ActivityList {
  if (outcome.kind !== 'ok') return failure(outcome);
  if (outcome.value.kind !== 'page') return { phase: 'not_available' };
  const { page } = outcome.value;
  return {
    phase: 'ready',
    entries: page.entries,
    cursor: page.cursor,
    notices: noticesAfter(NO_NOTICES, page.chain, page),
    more: 'idle',
  };
}

/**
 * The first look, when it has something to show. An empty one says nothing:
 * money may have arrived that only the chain knows about.
 */
export function firstLook(outcome: ApiOutcome<ActivityAnswer>): ReadyList | null {
  const list = firstPage(outcome);
  return list.phase === 'ready' && list.entries.length > 0 ? list : null;
}

/** "More" was asked for: the list stays, marked as loading more. */
export function askingMore(list: ActivityList): ActivityList {
  return list.phase === 'ready' && list.cursor !== null ? { ...list, more: 'loading' } : list;
}

/**
 * The list once a further page came back: its entries appended (an entry
 * already listed is not listed again), or the list as it was with "More"
 * marked failed. A signed-out answer ends the list, as for the first page.
 */
export function nextPage(list: ActivityList, outcome: ApiOutcome<ActivityAnswer>): ActivityList {
  if (list.phase !== 'ready') return list;
  if (outcome.kind === 'signed-out') return { phase: 'signed_out' };
  if (outcome.kind === 'ok' && outcome.value.kind === 'expired')
    return { ...list, more: 'expired' };
  if (outcome.kind !== 'ok' || outcome.value.kind !== 'page') return { ...list, more: 'failed' };
  const { page } = outcome.value;
  const listed = new Set(list.entries.map((entry) => entry.signature));
  const fresh = page.entries.filter((entry) => !listed.has(entry.signature));
  return {
    phase: 'ready',
    entries: [...list.entries, ...fresh],
    cursor: page.cursor,
    notices: noticesAfter(list.notices, page.chain, page),
    more: 'idle',
  };
}
