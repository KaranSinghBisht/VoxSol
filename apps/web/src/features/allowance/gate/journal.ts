import { isAddress, type Address } from '@solana/kit';
import { z } from 'zod';
import { LIFE_LAG_BLOCKS } from '@/features/send/send-state';
import { allowanceConnection, JOURNAL_STORE, JOURNAL_USER_INDEX } from '../database';
import { copyBytes } from './bytes';
import { operationIsExit, type AllowanceOperation } from './constants';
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
      /** The signatures of the rows that cannot be read, to be looked up on the chain and removed. */
      readonly broken: readonly string[];
    };

export interface Journal {
  /** Every entry for this user. A damaged row that still has a signature is deleted. */
  get(userId: string): Promise<JournalRead>;
  put(entry: JournalEntry): Promise<void>;
  /** The only delete. One signature, so another entry for the same user stays. */
  remove(signature: string): Promise<boolean>;
}

const Stored = z.object({
  userId: z.string().min(1),
  operation: z.enum(['stop', 'move_home', 'stop_and_home', 'pay']),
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

function entryOf(parsed: z.infer<typeof Stored>, signedWire: Uint8Array): JournalEntry {
  return {
    userId: parsed.userId,
    operation: parsed.operation,
    config: parsed.config,
    signature: parsed.signature,
    signedWire,
    lastValidBlockHeight: BigInt(parsed.lastValidBlockHeight),
    committedAtMs: parsed.committedAtMs,
  };
}

/** A row as it was written, or null when it no longer matches its bytes. */
async function readRow(row: unknown): Promise<JournalEntry | null> {
  const parsed = Stored.safeParse(row);
  if (!parsed.success) return null;
  const signedWire = Uint8Array.from(parsed.data.signedWire);
  if ((await sha256Hex(signedWire)) !== parsed.data.hash) return null;
  return entryOf(parsed.data, signedWire);
}

async function dropBroken(db: IDBDatabase, broken: readonly string[]): Promise<boolean> {
  try {
    for (const signature of broken) await removeJournal(db, signature);
    return true;
  } catch {
    return false;
  }
}

async function readJournal(db: IDBDatabase, userId: string): Promise<JournalRead> {
  const rows = await readRows(db, userId);
  if (rows.length === 0) return { status: 'empty' };
  const entries: JournalEntry[] = [];
  const broken: string[] = [];
  let unnamed = false;
  for (const row of rows) {
    const entry = await readRow(row);
    if (entry !== null) {
      entries.push(entry);
      continue;
    }
    const keyed = Keyed.safeParse(row);
    if (!keyed.success) {
      unnamed = true;
      continue;
    }
    broken.push(keyed.data.signature);
  }
  const dropped = await dropBroken(db, broken);
  if (!dropped || unnamed) return { status: 'corrupt', entries, broken };
  if (entries.length === 0) return { status: 'empty' };
  return { status: 'ok', entries };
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
  if (!parsed.success) throw new Error('journal write failed');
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
 * the journal, or while any row no longer matches its bytes. An exit does
 * not ask. One entry is enough to block. Removing a different signature is not.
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
