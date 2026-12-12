import { getBase64Decoder, type Address } from '@solana/kit';
import { chainVerdict, type ChainVerdict } from '@/features/send/send-follow-view';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { markPresetJournaled, unmarkPresetJournaled, type PresetMark } from '../presets';
import { postRemembered, rememberSignature, type BroadcastResult } from './broadcast';
import { CLAIM_DEADLINE_MS, JOURNAL_WAIT_MS, SEND_WITHIN_MS } from './constants';
import { SETTLED } from './follow';
import type { Journal, JournalEntry, JournalRead } from './journal';
import { journalAnswer, type Delay } from './journal-wait';
import { permitKnown, readSignedPermit, takeForBroadcast, type AllowancePermit } from './permit';
import type { AllowanceChain, SentAllowance } from './types';

export type SubmitResult =
  | BroadcastResult
  | {
      readonly ok: false;
      readonly code:
        'stale' | 'already_sent' | 'not_checked' | 'changed_after_signing' | 'invalid_input';
    };

/** A pay or a trade whose ask was not claimed. An exit never claims, so this stays off an exit sentence. */
export type ClaimedSubmit = SubmitResult | { readonly ok: false; readonly code: 'request_gone' };

/** `claimed` or `already` may be sent. `refused` is any other answer. `lost` means no answer came back. */
export type ClaimHold = 'claimed' | 'already' | 'refused' | 'lost';

export interface SubmitInput {
  readonly permit: AllowancePermit;
  readonly signed: Uint8Array;
  readonly userId: string;
  readonly chain: Pick<AllowanceChain, 'sendTransaction'>;
  readonly journal: Journal;
  /** Replaces the two-second wait. Production omits it. */
  readonly delay?: Delay;
  /**
   * The device key's address, loaded inside the spend lock. submitSpend
   * requires it and compares it with the permit. An exit omits it.
   */
  readonly deviceAddress?: () => Promise<Address | null>;
  /** Stores the signature on the ask. Absent when this send has no ask. */
  readonly claim?: (signature: string) => Promise<ClaimHold>;
  /**
   * Marks the stored preset as started once a setup row is journaled. Tests pass a stand-in.
   * `true` counts as marked and is not undone: a stand-in did not say it wrote the row.
   * `fresh` is a mark this call wrote, and a late one is taken back.
   */
  readonly markStarted?: (userId: string, config: Address) => Promise<boolean | PresetMark>;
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

interface OpenedSend {
  readonly signature: string;
  readonly record: Fresh;
  readonly entry: JournalEntry;
  readonly sent: SentAllowance;
}

async function openSigned(
  input: SubmitInput,
): Promise<OpenedSend | Exclude<ClaimedSubmit, BroadcastResult>> {
  if (!permitKnown(input.permit)) return { ok: false, code: 'not_checked' };
  const signed = await readSignedPermit(input.permit, input.signed);
  if (signed === null) return { ok: false, code: 'changed_after_signing' };
  const record = takeForBroadcast(input.permit, sendWindow(input));
  if (typeof record === 'string') return { ok: false, code: record };
  const signature = signed.signature;
  return {
    signature,
    record,
    entry: entryOf(input, record, signature),
    sent: sentOfRecord(input, record, signature),
  };
}

/** A throw is a lost answer: the claim may have been stored and the reply dropped. */
async function claimHeld(input: SubmitInput, signature: string): Promise<ClaimHold | 'none'> {
  if (input.claim === undefined) return 'none';
  try {
    return await input.claim(signature);
  } catch {
    return 'lost';
  }
}

/**
 * An ask keeps room for its claim. A setup keeps room for the journal write
 * and for the mark that records this phone started the account.
 */
function sendWindow(input: SubmitInput): number {
  if (input.permit.summary.operation === 'setup') {
    return SEND_WITHIN_MS - 2 * JOURNAL_WAIT_MS;
  }
  if (input.claim === undefined) return SEND_WITHIN_MS;
  return SEND_WITHIN_MS - JOURNAL_WAIT_MS - CLAIM_DEADLINE_MS;
}

async function dropRow(input: SubmitInput, signature: string): Promise<void> {
  // A delete that throws or never answers must not hold the spend lock.
  // The row then stays until a follow can read it.
  await journalAnswer(() => input.journal.remove(signature), input.delay);
}

function markKept(value: boolean | PresetMark): boolean {
  return value === true || value === 'fresh' || value === 'already';
}

function setupOpen(read: JournalRead, config: Address): boolean {
  if (read.status === 'empty') return false;
  return read.entries.some((entry) => entry.operation === 'setup' && entry.config === config);
}

/**
 * True when a setup row for this config is still open, or the journal cannot
 * be read. A failed read cannot prove that no retry relies on the mark.
 */
async function setupStillOpen(input: SubmitInput, config: Address): Promise<boolean> {
  const read = await journalAnswer(() => input.journal.get(input.userId), input.delay);
  if (!read.ok) return true;
  return setupOpen(read.value, config);
}

/** A late fresh mark is taken back unless some setup row for this config is still open. */
async function clearLateMark(input: SubmitInput, config: Address): Promise<void> {
  if (await setupStillOpen(input, config)) return;
  await unmarkPresetJournaled(input.userId, config);
}

/** A late `fresh` mark is taken back. An earlier step's mark, and a boolean stand-in, stay. */
function undoLateMark(
  marking: Promise<boolean | PresetMark>,
  input: SubmitInput,
  config: Address,
): void {
  marking
    .then((value) => {
      if (value !== 'fresh') return undefined;
      return clearLateMark(input, config);
    })
    .catch(() => undefined);
}

async function markForSend(input: SubmitInput, config: Address): Promise<boolean> {
  const mark = input.markStarted ?? markPresetJournaled;
  let marking: Promise<boolean | PresetMark>;
  try {
    marking = mark(input.userId, config);
  } catch {
    return false;
  }
  const marked = await journalAnswer(() => marking, input.delay);
  if (!marked.ok) {
    undoLateMark(marking, input, config);
    return false;
  }
  return markKept(marked.value);
}

/** Nothing was posted. The row stays so a follow can end it once the blockhash dies. */
function heldBack(sent: SentAllowance, journaled: boolean): BroadcastResult {
  return { ok: true, sent, journaled, accepted: false, rejected: false };
}

/**
 * Checks the signed bytes, then the time again, then writes the journal,
 * then claims, then sends. A refused claim removes that row and sends
 * nothing. A lost claim sends nothing and keeps the row. The browser
 * never releases a claim. The signature handed back is the one just verified.
 * This stays off the public gate index: a pay or a trade must not skip the lock.
 */
export async function broadcastChecked(input: SubmitInput): Promise<ClaimedSubmit> {
  const opened = await openSigned(input);
  if (!('signature' in opened)) return opened;
  const remembered = await rememberSignature({
    operation: opened.record.operation,
    put: () => input.journal.put(opened.entry),
    undo: () => input.journal.remove(opened.signature),
    delay: input.delay,
  });
  if (!remembered.ok) return remembered;
  if (opened.record.operation === 'setup') {
    // The journal row is already written. It stays until that transaction settles.
    // A miss, a throw, or a timeout sends nothing and drops only this attempt's row.
    const marked = await markForSend(input, opened.record.config);
    if (!marked) {
      await dropRow(input, opened.signature);
      return { ok: false, code: 'journal_failed' };
    }
  }
  const held = await claimHeld(input, opened.signature);
  if (held === 'refused') {
    await dropRow(input, opened.signature);
    return { ok: false, code: 'request_gone' };
  }
  if (held === 'lost') return heldBack(opened.sent, remembered.journaled);
  return postRemembered({
    send: () => input.chain.sendTransaction(getBase64Decoder().decode(input.signed)),
    sent: opened.sent,
    journaled: remembered.journaled,
  });
}

/** An exit. A pay or a trade is refused here, before any send, so it cannot skip the lock. */
export async function submitAllowance(input: SubmitInput): Promise<SubmitResult> {
  const operation = input.permit.summary.operation;
  if (operation === 'pay' || operation === 'trade') return { ok: false, code: 'invalid_input' };
  const posted = await broadcastChecked(input);
  if (!posted.ok && posted.code === 'request_gone') return { ok: false, code: 'invalid_input' };
  return posted;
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
