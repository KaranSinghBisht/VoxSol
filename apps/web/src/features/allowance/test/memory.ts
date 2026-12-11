/** In-memory stand-ins for IndexedDB and the LockManager. No browser, no clock. */

interface MemoryRequest {
  result: unknown;
  onsuccess: ((event: Event) => void) | null;
}

function requestOf(result: unknown): MemoryRequest {
  const request: MemoryRequest = { result, onsuccess: null };
  let handler: ((event: Event) => void) | null = null;
  // The journal deletes only after it has read the row. Running the handler
  // as it is assigned keeps that read ahead of the transaction completing.
  Object.defineProperty(request, 'onsuccess', {
    get: () => handler,
    set: (fn: ((event: Event) => void) | null) => {
      handler = fn;
      fn?.call(request, new Event('success'));
    },
  });
  return request;
}

class MemoryStore {
  readonly rows = new Map<string, Record<string, unknown>>();
  private readonly indexes = new Map<string, string>();

  constructor(private readonly keyPath: string) {}

  createIndex(name: string, field: string): object {
    this.indexes.set(name, field);
    return {};
  }

  index(name: string): { getAll(key: string): MemoryRequest } {
    const field = this.indexes.get(name);
    if (field === undefined) throw new Error(`missing index ${name}`);
    return {
      getAll: (key: string) =>
        requestOf([...this.rows.values()].filter((row) => row[field] === key)),
    };
  }

  get(key: string): MemoryRequest {
    return requestOf(this.rows.get(key));
  }

  put(value: Record<string, unknown>): MemoryRequest {
    const key = value[this.keyPath];
    if (typeof key !== 'string') throw new Error('a row needs its key');
    this.rows.set(key, value);
    return { result: undefined, onsuccess: null };
  }

  delete(key: string): MemoryRequest {
    this.rows.delete(key);
    return { result: undefined, onsuccess: null };
  }
}

class MemoryTransaction {
  oncomplete: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onabort: ((event: Event) => void) | null = null;
  error: DOMException | null = null;

  constructor(private readonly stores: Map<string, MemoryStore>) {}

  objectStore(name: string): MemoryStore {
    const store = this.stores.get(name);
    if (store === undefined) throw new Error(`missing store ${name}`);
    return store;
  }

  complete(): void {
    this.oncomplete?.call(this, new Event('complete'));
  }
}

export interface MemoryDatabase {
  readonly factory: IDBFactory;
  readonly created: string[];
  readonly opened: { name: string; version: number }[];
  durability: string | undefined;
  hold: boolean;
  whenTransaction(): Promise<void>;
  release(): void;
  seed(store: string, row: Record<string, unknown>): void;
  row(store: string, userId: string): Record<string, unknown> | undefined;
}

/** A database that can already be at version 1, and can hold a transaction open. */
export function memoryDatabase(oldVersion = 0): MemoryDatabase {
  const stores = new Map<string, MemoryStore>();
  const created: string[] = [];
  const opened: { name: string; version: number }[] = [];
  const pending: MemoryTransaction[] = [];
  let durability: string | undefined;
  let hold = false;
  let waiter: (() => void) | null = null;

  const database = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string, options?: { keyPath?: string }) => {
      created.push(name);
      const keyPath = options?.keyPath ?? 'userId';
      let store = stores.get(name);
      if (store === undefined) {
        store = new MemoryStore(keyPath);
        stores.set(name, store);
      }
      return store;
    },
    transaction: (_store: string, _mode: IDBTransactionMode, options?: { durability?: string }) => {
      durability = options?.durability;
      const transaction = new MemoryTransaction(stores);
      if (hold) pending.push(transaction);
      else {
        queueMicrotask(() => {
          queueMicrotask(() => {
            transaction.complete();
          });
        });
      }
      waiter?.();
      waiter = null;
      return transaction;
    },
    close: () => undefined,
    onversionchange: null as ((event: Event) => void) | null,
    onclose: null as ((event: Event) => void) | null,
  };

  const factory = {
    open: (name: string, version: number) => {
      opened.push({ name, version });
      const request = {
        result: database,
        error: null as DOMException | null,
        onsuccess: null as ((event: Event) => void) | null,
        onerror: null as ((event: Event) => void) | null,
        onupgradeneeded: null as ((event: IDBVersionChangeEvent) => void) | null,
      };
      queueMicrotask(() => {
        request.onupgradeneeded?.({ oldVersion } as IDBVersionChangeEvent);
        request.onsuccess?.(new Event('success'));
      });
      return request;
    },
  };

  return {
    factory: factory as unknown as IDBFactory,
    created,
    opened,
    get durability() {
      return durability;
    },
    set durability(value: string | undefined) {
      durability = value;
    },
    get hold() {
      return hold;
    },
    set hold(value: boolean) {
      hold = value;
    },
    whenTransaction: () =>
      new Promise((resolve) => {
        waiter = resolve;
      }),
    release: () => {
      const ready = pending.splice(0);
      for (const transaction of ready) transaction.complete();
    },
    seed: (store, row) => {
      const userId = row.userId;
      if (typeof userId !== 'string') throw new Error('a seeded row needs a user id');
      let memory = stores.get(store);
      if (memory === undefined) {
        memory = new MemoryStore('userId');
        stores.set(store, memory);
      }
      memory.rows.set(userId, row);
    },
    row: (store, userId) => stores.get(store)?.rows.get(userId),
  };
}

/** `ifAvailable`: a held name answers null instead of waiting. */
export function memoryLocks(): LockManager {
  const held = new Set<string>();
  const request = (
    name: string,
    optionsOrCallback: { ifAvailable?: boolean } | ((lock: Lock | null) => unknown),
    maybeCallback?: (lock: Lock | null) => unknown,
  ) => {
    const options = typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback;
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
    if (callback === undefined) throw new Error('missing lock callback');
    if (held.has(name)) {
      if (options?.ifAvailable === true) return callback(null);
      throw new Error('lock would queue');
    }
    held.add(name);
    return Promise.resolve(callback({ name } as Lock)).finally(() => {
      held.delete(name);
    });
  };
  return { request } as unknown as LockManager;
}
