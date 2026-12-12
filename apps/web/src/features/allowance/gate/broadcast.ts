import type { ChainResult } from '@/features/chain/json-rpc';
import { journalFailureBlocks, type AllowanceOperation } from './constants';
import { journalAnswer, type Delay } from './journal-wait';
import type { SentAllowance } from './types';

export type BroadcastResult =
  | {
      readonly ok: true;
      readonly sent: SentAllowance;
      readonly journaled: boolean;
      readonly accepted: boolean;
      /**
       * Always false. A send that returns `ok: false` may already be on its
       * way, so it is not a refusal and the journal row stays.
       */
      readonly rejected: boolean;
    }
  | { readonly ok: false; readonly code: 'journal_failed' };

/** `work`'s promise, even when starting it throws. */
async function started(work: () => Promise<void>): Promise<void> {
  await work();
}

/**
 * Writes the journal row before anything else is asked of the chain. A write
 * that fails, or does not answer in two seconds, does not trap someone who
 * only wants to leave. A later operation stops here. A write that finishes
 * after that stop is taken back, so a row for something never sent is not
 * resent one day.
 */
export async function rememberSignature(input: {
  readonly operation: AllowanceOperation;
  readonly put: () => Promise<void>;
  /** Takes back a write that came too late to count. */
  readonly undo: () => Promise<unknown>;
  readonly delay?: Delay;
}): Promise<
  | { readonly ok: true; readonly journaled: boolean }
  | { readonly ok: false; readonly code: 'journal_failed' }
> {
  const writing = started(input.put);
  const wrote = (await journalAnswer(() => writing, input.delay)).ok;
  if (!wrote && journalFailureBlocks(input.operation)) {
    writing.then(input.undo).catch(() => undefined);
    return { ok: false, code: 'journal_failed' };
  }
  return { ok: true, journaled: wrote };
}

/**
 * Posts the signed bytes. `accepted` is the node's `ok`. `rejected` stays
 * false: a timeout, a 5xx, an unreadable 200, or "already processed" can all
 * mean the node already forwarded the transaction. The signature is the one
 * in `sent`, from the signed bytes, never the string the node returns.
 */
export async function postRemembered(input: {
  readonly send: () => Promise<ChainResult<string>>;
  readonly sent: SentAllowance;
  readonly journaled: boolean;
}): Promise<BroadcastResult> {
  let accepted: boolean;
  try {
    const posted = await input.send();
    accepted = posted.ok;
  } catch {
    accepted = false;
  }
  return { ok: true, sent: input.sent, journaled: input.journaled, accepted, rejected: false };
}

/** The journal write, then the send. A pay or a trade claims between the two. */
export async function broadcastAfterJournal(input: {
  readonly operation: AllowanceOperation;
  readonly put: () => Promise<void>;
  readonly undo: () => Promise<unknown>;
  readonly send: () => Promise<ChainResult<string>>;
  readonly sent: SentAllowance;
  readonly delay?: Delay;
}): Promise<BroadcastResult> {
  const remembered = await rememberSignature(input);
  if (!remembered.ok) return remembered;
  return postRemembered({ send: input.send, sent: input.sent, journaled: remembered.journaled });
}
