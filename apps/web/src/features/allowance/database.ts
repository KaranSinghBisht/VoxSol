/**
 * One IndexedDB database for the allowance: the device key, the presets a
 * later slice stores, and the journal of signed transactions that may still
 * need sending. Version 2 creates all three. A browser that already has
 * version 1 keeps `device-keys` and gains the other two.
 *
 * The journal is keyed by signature, with an index on `userId`. One user's
 * exit must not replace another transaction that has not landed. No browser
 * holds version 2 yet, so this is the shape it is created in.
 *
 * Each call to `allowanceConnection` is its own opening. Two operations on
 * one connection share a reopen; a second call opens again. That is what
 * the device-key tests lock in.
 */

export const ALLOWANCE_DB_NAME = 'voxsol-allowance';
export const ALLOWANCE_DB_VERSION = 2;
export const DEVICE_STORE = 'device-keys';
export const PRESET_STORE = 'presets';
export const JOURNAL_STORE = 'journal';
export const JOURNAL_USER_INDEX = 'userId';

function isInvalidStateError(error: unknown): error is DOMException {
  return error instanceof DOMException && error.name === 'InvalidStateError';
}

function createStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(DEVICE_STORE)) {
    db.createObjectStore(DEVICE_STORE, { keyPath: 'userId' });
  }
  if (!db.objectStoreNames.contains(PRESET_STORE)) {
    db.createObjectStore(PRESET_STORE, { keyPath: 'userId' });
  }
  if (!db.objectStoreNames.contains(JOURNAL_STORE)) {
    const journal = db.createObjectStore(JOURNAL_STORE, { keyPath: 'signature' });
    journal.createIndex(JOURNAL_USER_INDEX, 'userId');
  }
}

function openDatabase(factory: () => IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let blocked = false;
    const request = factory().open(ALLOWANCE_DB_NAME, ALLOWANCE_DB_VERSION);
    request.onupgradeneeded = () => {
      createStores(request.result);
    };
    // Another tab can hold the previous version open, and then this request
    // never settles. Fail it. A connection that arrives later is closed so
    // it cannot block the next open.
    request.onblocked = () => {
      blocked = true;
      reject(new Error('could not open the allowance database'));
    };
    request.onsuccess = () => {
      if (blocked) {
        request.result.close();
        return;
      }
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('could not open the allowance database'));
    };
  });
}

export interface AllowanceConnection {
  open: () => Promise<IDBDatabase>;
  run: <T>(operation: (open: IDBDatabase) => Promise<T>) => Promise<T>;
}

/**
 * One opening at a time. Two operations that both find the connection closed
 * await the same promise, so the second open cannot replace the first. The
 * factory is asked for only then: some browsers have none, and even reading
 * the name throws there.
 */
export function allowanceConnection(factory: () => IDBFactory): AllowanceConnection {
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
