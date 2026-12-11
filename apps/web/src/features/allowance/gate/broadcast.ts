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
    }
  | { readonly ok: false; readonly code: 'journal_failed' };

/** `work`'s promise, even when starting it throws. */
async function started(work: () => Promise<void>): Promise<void> {
  await work();
}

/**
 * The journal is written before the bytes are sent, so a crash can resend
 * them. A journal that fails, or does not answer in two seconds, does not
 * trap someone who only wants to leave. A later operation stops here and is
 * not sent. `ok: false` means nothing was sent. `ok: true`
 * means it was posted or may have been: the node can accept a transaction
 * and then fail the reply. The signature is the one in `sent`, from the
 * signed bytes, never the string the node returns.
 */
export async function broadcastAfterJournal(input: {
  readonly operation: AllowanceOperation;
  readonly put: () => Promise<void>;
  /** Takes back a write that came too late to count. */
  readonly undo: () => Promise<unknown>;
  readonly send: () => Promise<ChainResult<string>>;
  readonly sent: SentAllowance;
  readonly delay?: Delay;
}): Promise<BroadcastResult> {
  const writing = started(input.put);
  const wrote = (await journalAnswer(() => writing, input.delay)).ok;
  if (!wrote && journalFailureBlocks(input.operation)) {
    // The write may still finish, and a row for something never sent would be resent one day.
    writing.then(input.undo).catch(() => undefined);
    return { ok: false, code: 'journal_failed' };
  }
  let accepted: boolean;
  try {
    accepted = (await input.send()).ok;
  } catch {
    accepted = false;
  }
  return { ok: true, sent: input.sent, journaled: wrote, accepted };
}
