import { getBase64Decoder } from '@solana/kit';
import { chainVerdict, type ChainVerdict } from '@/features/send/send-follow-view';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { broadcastAfterJournal, type BroadcastResult } from './broadcast';
import { SETTLED } from './follow';
import type { Journal, JournalEntry } from './journal';
import type { Delay } from './journal-wait';
import { permitKnown, readSignedPermit, takeForBroadcast, type AllowancePermit } from './permit';
import type { AllowanceChain, SentAllowance } from './types';

export type SubmitResult =
  | BroadcastResult
  | {
      readonly ok: false;
      readonly code: 'stale' | 'already_sent' | 'not_checked' | 'changed_after_signing';
    };

export interface SubmitInput {
  readonly permit: AllowancePermit;
  readonly signed: Uint8Array;
  readonly userId: string;
  readonly chain: Pick<AllowanceChain, 'sendTransaction'>;
  readonly journal: Journal;
  /** Replaces the two-second wait. Production omits it. */
  readonly delay?: Delay;
}

type Fresh = Exclude<ReturnType<typeof takeForBroadcast>, string>;

function entryOf(input: SubmitInput, record: Fresh, signature: string): JournalEntry {
  return {
    userId: input.userId,
    operation: record.operation,
    config: record.config,
    signature,
    signedWire: input.signed,
    lastValidBlockHeight: record.lastValidBlockHeight,
    committedAtMs: record.atMs,
  };
}

function sentOfRecord(input: SubmitInput, record: Fresh, signature: string): SentAllowance {
  return {
    signature,
    operation: record.operation,
    config: record.config,
    signedWire: input.signed,
    lifeBound: record.lastValidBlockHeight + LIFE_LAG_BLOCKS,
  };
}

/**
 * Checks the signed bytes, then the time again: a passkey prompt can stay
 * open for two minutes, longer than the transaction lives. Then the journal,
 * then the send. The signature handed back is the one just verified.
 */
export async function submitAllowance(input: SubmitInput): Promise<SubmitResult> {
  if (!permitKnown(input.permit)) return { ok: false, code: 'not_checked' };
  const signed = await readSignedPermit(input.permit, input.signed);
  if (signed === null) return { ok: false, code: 'changed_after_signing' };
  const record = takeForBroadcast(input.permit);
  if (typeof record === 'string') return { ok: false, code: record };
  return broadcastAfterJournal({
    operation: record.operation,
    put: () => input.journal.put(entryOf(input, record, signed.signature)),
    undo: () => input.journal.remove(signed.signature),
    send: () => input.chain.sendTransaction(getBase64Decoder().decode(input.signed)),
    sent: sentOfRecord(input, record, signed.signature),
    delay: input.delay,
  });
}

export type ResendResult =
  | { readonly ok: true; readonly sent: SentAllowance; readonly accepted: boolean }
  | { readonly ok: false; readonly code: 'settled'; readonly verdict: ChainVerdict }
  | { readonly ok: false; readonly code: 'chain_unavailable' };

type ResendChain = Pick<
  AllowanceChain,
  'sendTransaction' | 'getSignatureStatus' | 'getFinalizedPoint' | 'historyWindow'
>;

async function postAgain(chain: ResendChain, sent: SentAllowance): Promise<boolean> {
  try {
    const posted = await chain.sendTransaction(getBase64Decoder().decode(sent.signedWire));
    return posted.ok;
  } catch {
    return false;
  }
}

/** Sends the stored bytes. Asks nobody to sign, takes no lock, and skips the pin. */
export async function resendAllowance(
  chain: ResendChain,
  sent: SentAllowance,
): Promise<ResendResult> {
  let verdict: ChainVerdict;
  try {
    verdict = await chainVerdict(chain, sent.signature, sent.lifeBound, true);
  } catch {
    return { ok: false, code: 'chain_unavailable' };
  }
  if (SETTLED.has(verdict)) return { ok: false, code: 'settled', verdict };
  return { ok: true, sent, accepted: await postAgain(chain, sent) };
}
