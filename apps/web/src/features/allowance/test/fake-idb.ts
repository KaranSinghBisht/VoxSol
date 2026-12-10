import type { DeviceKeyRecord, DeviceKeyStore } from '../device/store';

/**
 * An in-memory store with structured-clone semantics, for tests. Real keys,
 * no IndexedDB: cloning on put and on get matches what a real store's
 * transaction does, so a test sees a fresh `CryptoKey`, not the same object.
 */
export function fakeDeviceKeyStore(): DeviceKeyStore & { keys(): string[] } {
  const records = new Map<string, DeviceKeyRecord>();
  return {
    get: (userId) => {
      const record = records.get(userId);
      return Promise.resolve(record === undefined ? null : structuredClone(record));
    },
    putIfAbsent: (record) => {
      if (records.has(record.userId)) return Promise.resolve('exists');
      records.set(record.userId, structuredClone(record));
      return Promise.resolve('stored');
    },
    delete: (userId) => {
      records.delete(userId);
      return Promise.resolve();
    },
    keys: () => [...records.keys()],
  };
}
