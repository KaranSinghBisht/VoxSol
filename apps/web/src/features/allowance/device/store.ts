import { allowanceConnection, DEVICE_STORE } from '../database';

/** One user's device key, keyed by the user id. The private key never leaves IndexedDB. */
export interface DeviceKeyRecord {
  readonly userId: string;
  readonly keyPair: CryptoKeyPair;
}

/**
 * The storage the device key lives in. Tests swap in an in-memory fake that
 * clones on put and get, so no test runs a real IndexedDB.
 */
export interface DeviceKeyStore {
  get(userId: string): Promise<DeviceKeyRecord | null>;
  putIfAbsent(record: DeviceKeyRecord): Promise<'stored' | 'exists'>;
  delete(userId: string): Promise<void>;
}

const STORE_NAME = DEVICE_STORE;

function getRecord(db: IDBDatabase, userId: string): Promise<DeviceKeyRecord | null> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(userId);
    transaction.oncomplete = () => {
      resolve((request.result as DeviceKeyRecord | undefined) ?? null);
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('device key store read failed'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('device key store read aborted'));
    };
  });
}

function putIfAbsentRecord(db: IDBDatabase, record: DeviceKeyRecord): Promise<'stored' | 'exists'> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' });
    const store = transaction.objectStore(STORE_NAME);
    let outcome: 'stored' | 'exists' = 'stored';
    const request = store.get(record.userId);
    request.onsuccess = () => {
      if (request.result === undefined) {
        store.put(record);
      } else {
        outcome = 'exists';
      }
    };
    transaction.oncomplete = () => {
      resolve(outcome);
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('device key store write failed'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('device key store write aborted'));
    };
  });
}

function deleteRecord(db: IDBDatabase, userId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite', { durability: 'strict' });
    transaction.objectStore(STORE_NAME).delete(userId);
    transaction.oncomplete = () => {
      resolve();
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('device key store delete failed'));
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('device key store delete aborted'));
    };
  });
}

/**
 * Opens `voxsol-allowance` (version 2: `device-keys`, `presets`, `journal`).
 * A closed connection is reopened, and every caller of this function shares
 * that one opening. A failure clears the stored connection only when it is
 * still the one that failed, then the operation tries once more.
 */
export async function openDeviceKeyStore(factory: IDBFactory = indexedDB): Promise<DeviceKeyStore> {
  const connection = allowanceConnection(() => factory);
  await connection.open();
  return {
    get: (userId) => connection.run((open) => getRecord(open, userId)),
    putIfAbsent: (record) => connection.run((open) => putIfAbsentRecord(open, record)),
    delete: (userId) => connection.run((open) => deleteRecord(open, userId)),
  };
}
