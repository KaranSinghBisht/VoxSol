import 'server-only';
import {
  otherVersion,
  type FinalizedTransaction,
  type TransactionRead,
} from '@/features/chain/swap-reads';
import type { StoredSwap, SwapServerDeps } from './deps';
import { walkWindow, windowOf } from './find-landed';
import { ChainFault, fromChain } from './result';

export type SettleDeps = Pick<SwapServerDeps, 'store' | 'chain' | 'log'>;

export interface SettleContext {
  readonly userId: string;
  readonly wallet: string;
  readonly proposal: StoredSwap;
  readonly signature: string;
  /** The claimed transaction's life bound: past it, the transaction can never land. */
  readonly bound: bigint;
}

/** What a search came to: the transaction, proof it isn't there, or not yet. */
export type SearchOutcome =
  | { readonly kind: 'found'; readonly transaction: FinalizedTransaction }
  | { readonly kind: 'never' }
  | { readonly kind: 'undecided' };

const UNDECIDED: SearchOutcome = { kind: 'undecided' };

/**
 * Before the bound passes: the newest entries since the plan, at most a
 * run's reads, to show "landed" sooner. Nothing is concluded from not
 * finding it: it can still land.
 */
async function searchEarly(deps: SettleDeps, context: SettleContext, minContextSlot: bigint) {
  const since = { createdAt: context.proposal.createdAt, minContextSlot };
  const window = windowOf(context.wallet, context.signature, since, null);
  const walk = await walkWindow(deps.chain, window, { before: null, examined: 0 });
  return walk.kind === 'found' ? walk : UNDECIDED;
}

/**
 * Once the bound has passed: the window from the plan to the slot the
 * chain was at when that was first seen (kept, so the window never moves),
 * walked newest first from where the last run stopped (kept too). Every
 * entry in it read and none carrying the wallet's signature proves it
 * never landed.
 */
async function searchToTheEnd(
  deps: SettleDeps,
  context: SettleContext,
  point: { readonly slot: bigint },
): Promise<SearchOutcome> {
  const { userId, proposal } = context;
  const place = (await deps.store.searchOf(userId, proposal.id)) ?? {
    upperSlot: point.slot,
    examined: 0,
    before: null,
  };
  const since = { createdAt: proposal.createdAt, minContextSlot: point.slot };
  const window = windowOf(context.wallet, context.signature, since, place.upperSlot);
  const walk = await walkWindow(deps.chain, window, place);
  if (walk.kind === 'found') return walk;
  if (walk.kind === 'end') return { kind: 'never' };
  await deps.store.saveSearch(userId, proposal.id, { upperSlot: place.upperSlot, ...walk.place });
  deps.log('swap.search_continues', { examined: walk.place.examined, stuck: walk.stuck });
  return UNDECIDED;
}

/**
 * A swap whose fee someone else paid: found among the wallet's own
 * transactions, before or after its bound passes; proven never landed only
 * once past it, with the window read to its end.
 */
export async function settleBySearch(
  deps: SettleDeps,
  context: SettleContext,
): Promise<SearchOutcome> {
  const point = await fromChain(() => deps.chain.finalizedPoint());
  if (point.height <= context.bound) return searchEarly(deps, context, point.slot);
  return searchToTheEnd(deps, context, point);
}

/**
 * The wallet's own transaction read back by its signature: issued as
 * version 0, so another version can't be it, and the read is no answer.
 */
function ownTransaction(read: TransactionRead): FinalizedTransaction | null {
  if (read !== null && otherVersion(read)) {
    throw new ChainFault(new RangeError('The swap read back as another version than issued.'));
  }
  return read;
}

/** The archive's word is asked past this many blocks after the bound, as sends do (status.ts there). */
export const STATUS_HISTORY_BLOCKS = 10_000n;

/**
 * A swap the wallet paid for: its signature is the transaction's ID, so
 * sends' rule decides from the signature status alone, never a search:
 * finalized is landed; not found, past the bound, from a node not behind
 * the finalized point, and (far past) absent from the archive too, is never.
 */
export async function settleByStatus(
  deps: SettleDeps,
  context: SettleContext,
): Promise<
  | SearchOutcome
  | { readonly kind: 'landed_unread'; readonly slot: bigint; readonly failed: boolean }
> {
  const { signature, bound } = context;
  const landed = async (slot: bigint, failed: boolean) => {
    const transaction = ownTransaction(
      await fromChain(() => deps.chain.finalizedTransaction(signature)),
    );
    return transaction === null
      ? ({ kind: 'landed_unread', slot, failed } as const)
      : ({ kind: 'found', transaction } as const);
  };
  const seen = await fromChain(() => deps.chain.signatureStatus(signature));
  if (seen.state === 'finalized') return landed(seen.slot, seen.failed);
  if (seen.state === 'pending') return UNDECIDED;
  const point = await fromChain(() => deps.chain.finalizedPoint());
  if (point.height <= bound) return UNDECIDED;
  const again = await fromChain(() => deps.chain.signatureStatus(signature));
  if (again.state === 'finalized') return landed(again.slot, again.failed);
  if (again.state === 'pending') return UNDECIDED;
  if (again.contextSlot < point.slot) {
    throw new ChainFault(
      new RangeError('The status came from a node behind the finalized height.'),
    );
  }
  if (point.height - bound > STATUS_HISTORY_BLOCKS) {
    const archived = ownTransaction(
      await fromChain(() => deps.chain.finalizedTransaction(signature)),
    );
    if (archived !== null) return { kind: 'found', transaction: archived };
  }
  return { kind: 'never' };
}
