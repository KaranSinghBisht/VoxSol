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

const DB_NAME = 'voxsol-allowance';
const DB_VERSION = 1;
const STORE_NAME = 'device-keys';

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: 'userId' });
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('could not open the device key store'));
    };
  });
}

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

function isInvalidStateError(error: unknown): error is DOMException {
  return error instanceof DOMException && error.name === 'InvalidStateError';
}

/**
 * Opens `voxsol-allowance` (version 1, one object store `device-keys`).
 * A closed connection is reopened, and every caller shares that one opening.
 * A failure clears the stored connection only when it is still the one that
 * failed, then the operation tries once more.
 */
export async function openDeviceKeyStore(factory: IDBFactory = indexedDB): Promise<DeviceKeyStore> {
  const connection = sharedConnection(factory);
  await connection.open();
  return {
    get: (userId) => connection.run((open) => getRecord(open, userId)),
    putIfAbsent: (record) => connection.run((open) => putIfAbsentRecord(open, record)),
    delete: (userId) => connection.run((open) => deleteRecord(open, userId)),
  };
}

/**
 * One opening at a time. Two operations that both find the connection closed
 * await the same promise, so the second open cannot replace the first.
 */
function sharedConnection(factory: IDBFactory): {
  open: () => Promise<IDBDatabase>;
  run: <T>(operation: (open: IDBDatabase) => Promise<T>) => Promise<T>;
} {
  let db: IDBDatabase | null = null;
  let opening: Promise<IDBDatabase> | null = null;

  const wire = (current: IDBDatabase): void => {
    current.onversionchange = () => {
      current.close();
      if (db === current) db = null;
    };
    current.onclose = () => {
      if (db === current) db = null;
    };
  };

  const open = (): Promise<IDBDatabase> => {
    if (db !== null) return Promise.resolve(db);
    if (opening !== null) return opening;
    opening = openDatabase(factory)
      .then((opened) => {
        wire(opened);
        db = opened;
        return opened;
      })
      .finally(() => {
        opening = null;
      });
    return opening;
  };

  const run = async <T>(operation: (current: IDBDatabase) => Promise<T>): Promise<T> => {
    const current = await open();
    try {
      return await operation(current);
    } catch (error) {
      if (!isInvalidStateError(error)) throw error;
      if (db === current) db = null;
      return operation(await open());
    }
  };

  return { open, run };
}
