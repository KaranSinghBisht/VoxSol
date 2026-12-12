import type { Address } from '@solana/kit';
import type { AllowancePreset } from '@voxsol/allowance';
import { allowanceConnection, PRESET_STORE } from './database';

/** What is written before the first tap: who, which id, and the preset the chain must match. */
export interface AllowancePresetRecord {
  readonly userId: string;
  readonly n: number;
  readonly id: Uint8Array;
  readonly config: Address;
  readonly device: Address;
  readonly preset: AllowancePreset;
  /**
   * Set once a setup transaction for this preset has been journaled.
   * A review that was cancelled leaves this false, and that preset is not a started account.
   */
  readonly journaled?: boolean;
}

export interface PresetStore {
  get(userId: string): Promise<AllowancePresetRecord | null>;
  put(record: AllowancePresetRecord): Promise<void>;
}

export type PresetWrite =
  { readonly ok: true } | { readonly ok: false; readonly code: 'preset_unwritten' };

function copyRecord(record: AllowancePresetRecord): AllowancePresetRecord {
  const copy = structuredClone(record);
  return { ...copy, id: Uint8Array.from(record.id) };
}

function settle(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('preset write failed'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('preset write aborted'));
    };
  });
}

function putRecord(db: IDBDatabase, record: AllowancePresetRecord): Promise<void> {
  const transaction = db.transaction(PRESET_STORE, 'readwrite', { durability: 'strict' });
  transaction.objectStore(PRESET_STORE).put(copyRecord(record));
  return settle(transaction);
}

function getRecord(db: IDBDatabase, userId: string): Promise<AllowancePresetRecord | null> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PRESET_STORE, 'readonly');
    const request = transaction.objectStore(PRESET_STORE).get(userId);
    transaction.oncomplete = () => {
      const row = request.result as AllowancePresetRecord | undefined;
      resolve(row === undefined ? null : copyRecord(row));
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('preset read failed'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('preset read aborted'));
    };
  });
}

/** Opens the preset store. A failed write is reported by `writePreset`, not thrown to the screen. */
export async function openPresetStore(factory: IDBFactory = indexedDB): Promise<PresetStore> {
  const connection = allowanceConnection(() => factory);
  await connection.open();
  return {
    get: (userId) => connection.run((open) => getRecord(open, userId)),
    put: (record) => connection.run((open) => putRecord(open, record)),
  };
}

/**
 * True when this config's preset is marked now. A preset stored for another
 * config is left alone. A throw is not marked: the send must not go out.
 */
export async function markPresetJournaled(userId: string, config: Address): Promise<boolean> {
  try {
    const store = await openPresetStore();
    const row = await store.get(userId);
    if (row === null || row.config !== config) return false;
    if (row.journaled === true) return true;
    await store.put({ ...row, journaled: true });
    return true;
  } catch {
    return false;
  }
}

/** Strict durability. A rejection is `preset_unwritten`, and the tap does not proceed. */
export async function writePreset(
  store: PresetStore,
  record: AllowancePresetRecord,
): Promise<PresetWrite> {
  try {
    await store.put(copyRecord(record));
    return { ok: true };
  } catch {
    return { ok: false, code: 'preset_unwritten' };
  }
}
