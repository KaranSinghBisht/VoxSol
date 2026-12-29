import { isAddress, type Address } from '@solana/kit';
import * as z from 'zod';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { allowanceConnection, JOURNAL_STORE, JOURNAL_USER_INDEX } from '../database';
import { copyBytes } from './bytes';
import {
  EXIT_OPERATIONS,
  LATER_OPERATIONS,
  SWEEP_OPERATIONS,
  operationIsExit,
  type AllowanceOperation,
} from './constants';
import { journalAnswer, type Delay } from './journal-wait';
import type { SentAllowance } from './types';

/** What a caller stores. The hash is computed here and is not an input. */
export interface JournalEntry {
  readonly userId: string;
  readonly operation: AllowanceOperation;
  readonly config: Address;
  readonly signature: string;
  readonly signedWire: Uint8Array;
  readonly lastValidBlockHeight: bigint;
  readonly committedAtMs: number;
}

export type JournalRead =
  | { readonly status: 'empty' }
  | { readonly status: 'ok'; readonly entries: readonly JournalEntry[] }
  | {
      readonly status: 'corrupt';
      readonly entries: readonly JournalEntry[];
      /** Signatures still readable. The row stays until a follow sees it settled. */
      readonly broken: readonly string[];
    };

export interface Journal {
  /** Every entry this version can read. A damaged row stays until a follow sees it settled. */
  get(userId: string): Promise<JournalRead>;
  put(entry: JournalEntry): Promise<void>;
  /** The only delete. One signature, so another entry for the same user stays. */
  remove(signature: string): Promise<boolean>;
}

const Stored = z.object({
  userId: z.string().min(1),
  operation: z.string().min(1),
  config: z.string().refine((value): value is Address => isAddress(value)),
  signature: z.string().min(1),
  signedWire: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  lastValidBlockHeight: z.string().regex(/^[0-9]+$/),
  committedAtMs: z.number(),
});

/** The one field every row has, whatever else is wrong with it: the store's own key. */
const Keyed = z.object({ signature: z.string() });

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function settle<T>(transaction: IDBTransaction, value: () => T, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve(value());
    };
    transaction.onerror = () => {
      reject(new Error(label));
    };
    transaction.onabort = () => {
      reject(new Error(label));
    };
  });
}

function writeJournal(db: IDBDatabase, stored: z.infer<typeof Stored>): Promise<void> {
  const transaction = db.transaction(JOURNAL_STORE, 'readwrite', { durability: 'strict' });
  transaction.objectStore(JOURNAL_STORE).put(stored);
  return settle(transaction, () => undefined, 'journal write failed');
}

function readRows(db: IDBDatabase, userId: string): Promise<unknown[]> {
  const transaction = db.transaction(JOURNAL_STORE, 'readonly');
  const request = transaction.objectStore(JOURNAL_STORE).index(JOURNAL_USER_INDEX).getAll(userId);
  return settle(
    transaction,
    () => {
      const result: unknown = request.result;
      if (!Array.isArray(result)) return [];
      const rows: readonly unknown[] = result;
      return [...rows];
    },
    'journal read failed',
  );
}

function knownOperation(value: string): value is AllowanceOperation {
  return (
    (EXIT_OPERATIONS as readonly string[]).includes(value) ||
    (LATER_OPERATIONS as readonly string[]).includes(value) ||
    (SWEEP_OPERATIONS as readonly string[]).includes(value)
  );
}

function entryOf(
  parsed: z.infer<typeof Stored>,
  signedWire: Uint8Array,
  operation: AllowanceOperation,
): JournalEntry {
  return {
    userId: parsed.userId,
    operation,
    config: parsed.config,
    signature: parsed.signature,
    signedWire,
    lastValidBlockHeight: BigInt(parsed.lastValidBlockHeight),
    committedAtMs: parsed.committedAtMs,
  };
}

type RowJudgement =
  | { readonly kind: 'entry'; readonly entry: JournalEntry }
  | { readonly kind: 'broken'; readonly signature: string | null }
  | { readonly kind: 'unknown' };

function brokenRow(row: unknown): RowJudgement {
  const keyed = Keyed.safeParse(row);
  return { kind: 'broken', signature: keyed.success ? keyed.data.signature : null };
}

/** A bad hash is damage even when the operation is one this version does not know. */
async function judgeRow(row: unknown): Promise<RowJudgement> {
  const parsed = Stored.safeParse(row);
  if (!parsed.success) return brokenRow(row);
  const signedWire = Uint8Array.from(parsed.data.signedWire);
  if ((await sha256Hex(signedWire)) !== parsed.data.hash) {
    return { kind: 'broken', signature: parsed.data.signature };
  }
  if (!knownOperation(parsed.data.operation)) return { kind: 'unknown' };
  return { kind: 'entry', entry: entryOf(parsed.data, signedWire, parsed.data.operation) };
}

interface JudgedRows {
  readonly entries: JournalEntry[];
  readonly broken: string[];
  readonly unnamed: boolean;
  readonly unknown: boolean;
}

async function judgeRows(rows: readonly unknown[]): Promise<JudgedRows> {
  const entries: JournalEntry[] = [];
  const broken: string[] = [];
  let unnamed = false;
  let unknown = false;
  for (const row of rows) {
    const judged = await judgeRow(row);
    if (judged.kind === 'entry') entries.push(judged.entry);
    else if (judged.kind === 'unknown') unknown = true;
    else if (judged.signature === null) unnamed = true;
    else broken.push(judged.signature);
  }
  return { entries, broken, unnamed, unknown };
}

/** Nothing is deleted here. A follow removes a row only after the chain settles it. */
function reportRows(judged: JudgedRows): JournalRead {
  if (judged.broken.length > 0 || judged.unnamed) {
    return { status: 'corrupt', entries: judged.entries, broken: judged.broken };
  }
  if (judged.entries.length === 0 && !judged.unknown) return { status: 'empty' };
  return { status: 'ok', entries: judged.entries };
}

async function readJournal(db: IDBDatabase, userId: string): Promise<JournalRead> {
  const rows = await readRows(db, userId);
  if (rows.length === 0) return { status: 'empty' };
  return reportRows(await judgeRows(rows));
}

function removeJournal(db: IDBDatabase, signature: string): Promise<boolean> {
  const transaction = db.transaction(JOURNAL_STORE, 'readwrite', { durability: 'strict' });
  const store = transaction.objectStore(JOURNAL_STORE);
  let removed = false;
  const request = store.get(signature);
  request.onsuccess = () => {
    if (request.result !== undefined) {
      store.delete(signature);
      removed = true;
    }
  };
  return settle(transaction, () => removed, 'journal delete failed');
}

async function putJournal(db: IDBDatabase, entry: JournalEntry): Promise<void> {
  const signedWire = Uint8Array.from(entry.signedWire);
  const stored = {
    userId: entry.userId,
    operation: entry.operation,
    config: entry.config,
    signature: entry.signature,
    signedWire,
    hash: await sha256Hex(signedWire),
    lastValidBlockHeight: entry.lastValidBlockHeight.toString(10),
    committedAtMs: entry.committedAtMs,
  };
  const parsed = Stored.safeParse(stored);
  if (!parsed.success || !knownOperation(parsed.data.operation)) {
    throw new Error('journal write failed');
  }
  await writeJournal(db, parsed.data);
}

/**
 * A journal that has not opened anything yet. The first get, put or remove
 * opens the database. A failure there rejects that call. Making the journal
 * itself neither throws nor waits, so a screen always has one to pass on.
 */
export function allowanceJournal(factory: () => IDBFactory = () => indexedDB): Journal {
  const connection = allowanceConnection(factory);
  return {
    get: (userId) => connection.run((db) => readJournal(db, userId)),
    put: (entry) => connection.run((db) => putJournal(db, entry)),
    remove: (signature) => connection.run((db) => removeJournal(db, signature)),
  };
}

/** The signed bytes, followed on their own. The hash stays in the store. */
export function sentOf(entry: JournalEntry): SentAllowance {
  return {
    signature: entry.signature,
    operation: entry.operation,
    config: entry.config,
    signedWire: copyBytes(entry.signedWire),
    lifeBound: entry.lastValidBlockHeight + LIFE_LAG_BLOCKS,
  };
}

/**
 * A non-exit waits while any signed transaction for this user is still in
 * the journal, or while a row is damaged. An operation this version does not
 * know is not damage: it is kept, and it still blocks a later pay. An exit
 * does not ask. One known entry is enough to block. Removing a different
 * signature is not.
 */
export async function journalAllows(
  journal: Journal,
  userId: string,
  operation: AllowanceOperation,
  delay?: Delay,
): Promise<
  { ok: true } | { ok: false; code: 'unresolved_journal' | 'corrupt' | 'journal_failed' }
> {
  if (operationIsExit(operation)) return { ok: true };
  const read = await journalAnswer(() => journal.get(userId), delay);
  if (!read.ok) return { ok: false, code: 'journal_failed' };
  if (read.value.status === 'corrupt') return { ok: false, code: 'corrupt' };
  if (read.value.status === 'ok') return { ok: false, code: 'unresolved_journal' };
  return { ok: true };
}
