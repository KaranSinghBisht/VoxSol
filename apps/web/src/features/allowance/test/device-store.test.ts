import { describe, expect, it } from 'vitest';
import { allowanceConnection } from '../database';
import { openDeviceKeyStore } from '../device/store';

/** A transaction the store can complete or fail, without a real IndexedDB. */
class FakeTransaction {
  error: DOMException | null = null;
  oncomplete: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onabort: ((event: Event) => void) | null = null;

  objectStore(): { get: (key: string) => { result: undefined } } {
    return { get: () => ({ result: undefined }) };
  }

  succeed(): void {
    this.oncomplete?.call(this as unknown as IDBTransaction, new Event('complete'));
  }

  fail(error: DOMException): void {
    this.error = error;
    this.onerror?.call(this as unknown as IDBTransaction, new Event('error'));
  }
}

/**
 * A connection the tests can close, break, or hold. `broken` throws
 * InvalidStateError from transaction() without telling the store, so the store
 * still believes this connection is open.
 */
class FakeDatabase {
  onversionchange: ((event: IDBVersionChangeEvent) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  broken = false;
  hold = false;
  private closed = false;
  private readonly started: FakeTransaction[] = [];
  private waiting: ((transaction: FakeTransaction) => void) | null = null;
  private readonly storeNames = new Set<string>();

  close(): void {
    this.closed = true;
    this.onclose?.call(this as unknown as IDBDatabase, new Event('close'));
  }

  get objectStoreNames(): { contains(name: string): boolean } {
    return { contains: (name: string) => this.storeNames.has(name) };
  }

  createObjectStore(name: string): { createIndex: () => object } {
    this.storeNames.add(name);
    return { createIndex: () => ({}) };
  }

  transaction(): IDBTransaction {
    if (this.broken || this.closed) {
      throw new DOMException('connection is closing', 'InvalidStateError');
    }
    const transaction = new FakeTransaction();
    this.started.push(transaction);
    this.waiting?.(transaction);
    this.waiting = null;
    if (!this.hold)
      queueMicrotask(() => {
        transaction.succeed();
      });
    return transaction as unknown as IDBTransaction;
  }

  whenTransaction(): Promise<FakeTransaction> {
    const pending = this.started.find((transaction) => transaction.oncomplete === null);
    if (pending !== undefined) return Promise.resolve(pending);
    return new Promise((resolve) => {
      this.waiting = resolve;
    });
  }
}

function fakeIndexedDb(): { factory: IDBFactory; connections: FakeDatabase[] } {
  const connections: FakeDatabase[] = [];
  const factory = {
    open(): IDBOpenDBRequest {
      const database = new FakeDatabase();
      connections.push(database);
      const request = {
        result: database as unknown as IDBDatabase,
        error: null as DOMException | null,
        onupgradeneeded: null as
          ((this: IDBOpenDBRequest, ev: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((this: IDBOpenDBRequest, ev: Event) => void) | null,
        onerror: null as ((this: IDBOpenDBRequest, ev: Event) => void) | null,
      };
      queueMicrotask(() => {
        const upgrade = new Event('upgradeneeded');
        Object.defineProperty(upgrade, 'oldVersion', { value: 0 });
        request.onupgradeneeded?.call(
          request as unknown as IDBOpenDBRequest,
          upgrade as IDBVersionChangeEvent,
        );
        request.onsuccess?.call(request as unknown as IDBOpenDBRequest, new Event('success'));
      });
      return request as unknown as IDBOpenDBRequest;
    },
  };
  return { factory: factory as unknown as IDBFactory, connections };
}

function firstConnection(connections: FakeDatabase[]): FakeDatabase {
  const connection = connections[0];
  if (connection === undefined) throw new Error('the store did not open a connection');
  return connection;
}

describe('openDeviceKeyStore', () => {
  it('shares one reopen when two operations find the connection closed', async () => {
    const idb = fakeIndexedDb();
    const store = await openDeviceKeyStore(idb.factory);
    firstConnection(idb.connections).broken = true;
    await expect(Promise.all([store.get('a'), store.get('b')])).resolves.toEqual([null, null]);
    expect(idb.connections).toHaveLength(2);
  });

  it('drops a failed connection only when it is still the open one', async () => {
    const idb = fakeIndexedDb();
    const store = await openDeviceKeyStore(idb.factory);
    const original = firstConnection(idb.connections);
    original.hold = true;
    const stalled = store.get('user-1');
    const transaction = await original.whenTransaction();
    original.close();
    await store.get('user-2');
    transaction.fail(new DOMException('closed', 'InvalidStateError'));
    await expect(stalled).resolves.toBeNull();
    expect(idb.connections).toHaveLength(2);
  });

  it('fails an open that another tab is blocking', async () => {
    let closed = false;
    const opened = {
      onblocked: null as ((event: Event) => void) | null,
      onsuccess: null as ((event: Event) => void) | null,
      onerror: null as ((event: Event) => void) | null,
      onupgradeneeded: null as ((event: Event) => void) | null,
      error: null as DOMException | null,
      result: {
        close: () => {
          closed = true;
        },
      },
    };
    const factory = { open: () => opened };
    const connection = allowanceConnection(() => factory as unknown as IDBFactory);
    const pending = connection.open();
    expect(opened.onblocked).toEqual(expect.any(Function));
    opened.onblocked?.(new Event('blocked'));
    await expect(pending).rejects.toThrow('could not open the allowance database');
    opened.onsuccess?.(new Event('success'));
    expect(closed).toBe(true);
  });
});
