import {
  compileTransaction,
  createTransactionMessage,
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  verifySignature,
  type Address,
  type Blockhash,
  type ReadonlyUint8Array,
} from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import {
  DeviceKeyCannotSignError,
  DeviceKeyUnavailableError,
  PROBE_ID_PREFIX,
  canHoldDeviceKey,
  createDeviceSigner,
  deleteDeviceKey,
  loadDeviceSigner,
  probeDeviceKey,
  type DeviceKeyChannel,
  type ProbeDeps,
} from '../device/key';
import type { Persistence } from '../device/persistence';
import type { DeviceKeyRecord, DeviceKeyStore } from '../device/store';
import { fakeDeviceKeyStore } from './fake-idb';

function fakePersistence(persist: boolean, persisted = true): Persistence {
  return {
    persist: () => Promise.resolve(persist),
    persisted: () => Promise.resolve(persisted),
  };
}

const rejectingPersistence: Persistence = {
  persist: () => Promise.reject(new Error('no persist')),
  persisted: () => Promise.resolve(true),
};

function fakeChannel(): DeviceKeyChannel {
  return { post: vi.fn(), close: vi.fn() };
}

function probeDeps(overrides: Partial<ProbeDeps> = {}): ProbeDeps {
  return {
    store: fakeDeviceKeyStore(),
    generate: () => generateKeyPair(),
    sign: (key, message) => signBytes(key, message),
    verify: (key, signature, message) => verifySignature(key, signature, message),
    ...overrides,
  };
}

function storeOverriding(overrides: Partial<DeviceKeyStore>): DeviceKeyStore {
  return { ...fakeDeviceKeyStore(), ...overrides };
}

async function readySigner() {
  const store = fakeDeviceKeyStore();
  const created = await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
  if (!created.ok) throw new Error('expected a device signer');
  return { store, signer: created.signer };
}

function compiledTransaction(feePayer: Address) {
  const blockhash = getAddressDecoder().decode(
    new Uint8Array(32).fill(250),
  ) as unknown as Blockhash;
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (each) => setTransactionMessageFeePayer(feePayer, each),
    (each) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash, lastValidBlockHeight: 1_000n },
        each,
      ),
  );
  return compileTransaction(message);
}

describe('createDeviceSigner', () => {
  it('creates a key whose private half is non-extractable and cannot be exported', async () => {
    const store = fakeDeviceKeyStore();
    const result = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const record = await store.get('user-1');
    if (record === null) throw new Error('no stored key');
    expect(record.keyPair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', record.keyPair.privateKey)).rejects.toThrow();
  });

  it('creating twice keeps the first key and does not replace it', async () => {
    const store = fakeDeviceKeyStore();
    const first = await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const second = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true),
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.signer.address).toBe(first.signer.address);
  });

  it('returns the key already in the store when another tab got there first', async () => {
    const store = fakeDeviceKeyStore();
    const other = await generateKeyPair();
    await store.putIfAbsent({ userId: 'user-1', keyPair: other });
    const otherAddress = await getAddressFromPublicKey(other.publicKey);
    const result = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.signer.address).toBe(otherAddress);
  });

  it('two users in one store never see each other key or address', async () => {
    const store = fakeDeviceKeyStore();
    const a = await createDeviceSigner(store, 'user-a', { persistence: fakePersistence(true) });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    await expect(loadDeviceSigner(store, 'user-b')).resolves.toEqual({
      ok: false,
      problem: 'absent',
    });
    const b = await createDeviceSigner(store, 'user-b', { persistence: fakePersistence(true) });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(a.signer.address).not.toBe(b.signer.address);
  });

  it('reports storage_unavailable when a stored key is followed by a get that returns nothing', async () => {
    const store = storeOverriding({ get: () => Promise.resolve(null) });
    const result = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true),
    });
    expect(result).toEqual({ ok: false, problem: 'storage_unavailable' });
  });

  it('returns invalid_record, not a rejection, when the store returns junk', async () => {
    const store = storeOverriding({
      get: () =>
        Promise.resolve({ userId: 'user-1', keyPair: 'junk' } as unknown as DeviceKeyRecord),
    });
    await expect(
      createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) }),
    ).resolves.toEqual({ ok: false, problem: 'invalid_record' });
  });

  it('returns storage_unavailable, not a rejection, when the store get rejects', async () => {
    const store = storeOverriding({ get: () => Promise.reject(new Error('get failed')) });
    await expect(
      createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) }),
    ).resolves.toEqual({ ok: false, problem: 'storage_unavailable' });
  });

  it('refuses an empty user id without touching the store', async () => {
    const putIfAbsent = vi.fn();
    const store = storeOverriding({ putIfAbsent });
    const result = await createDeviceSigner(store, '', { persistence: fakePersistence(true) });
    expect(result).toEqual({ ok: false, problem: 'invalid_user_id' });
    expect(putIfAbsent).not.toHaveBeenCalled();
  });

  it('refuses a reserved probe-prefixed id without touching the store', async () => {
    const putIfAbsent = vi.fn();
    const store = storeOverriding({ putIfAbsent });
    const result = await createDeviceSigner(store, `${PROBE_ID_PREFIX}abc`, {
      persistence: fakePersistence(true),
    });
    expect(result).toEqual({ ok: false, problem: 'invalid_user_id' });
    expect(putIfAbsent).not.toHaveBeenCalled();
  });

  it('warns may_be_cleared when persist returns false, and still returns the signer', async () => {
    const store = fakeDeviceKeyStore();
    const result = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(false),
    });
    expect(result).toMatchObject({ ok: true, persistence: 'may_be_cleared' });
  });

  it('warns may_be_cleared when persist rejects, and still returns the signer', async () => {
    const store = fakeDeviceKeyStore();
    const result = await createDeviceSigner(store, 'user-1', { persistence: rejectingPersistence });
    expect(result).toMatchObject({ ok: true, persistence: 'may_be_cleared' });
  });
});

describe('loadDeviceSigner', () => {
  it('refuses a stored key whose private half is extractable', async () => {
    const store = fakeDeviceKeyStore();
    const extractable = await generateKeyPair(true);
    await store.putIfAbsent({ userId: 'user-1', keyPair: extractable });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'extractable',
    });
  });

  it('refuses a stored key whose flag says false but whose export succeeds', async () => {
    const store = fakeDeviceKeyStore();
    const real = await generateKeyPair();
    await store.putIfAbsent({ userId: 'user-1', keyPair: real });
    const spy = vi.spyOn(crypto.subtle, 'exportKey').mockResolvedValue(new ArrayBuffer(48));
    try {
      await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
        ok: false,
        problem: 'extractable',
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('returns invalid_record when the export rejection is not the non-extractable error', async () => {
    const store = fakeDeviceKeyStore();
    const real = await generateKeyPair();
    await store.putIfAbsent({ userId: 'user-1', keyPair: real });
    const spy = vi.spyOn(crypto.subtle, 'exportKey').mockRejectedValue(new TypeError('not a key'));
    try {
      await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
        ok: false,
        problem: 'invalid_record',
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('returns absent when no key is stored', async () => {
    const store = fakeDeviceKeyStore();
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'absent',
    });
  });

  it('returns mismatched_pair when the two halves are from different pairs', async () => {
    const store = fakeDeviceKeyStore();
    const a = await generateKeyPair();
    const b = await generateKeyPair();
    await store.putIfAbsent({
      userId: 'user-1',
      keyPair: { privateKey: a.privateKey, publicKey: b.publicKey },
    });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'mismatched_pair',
    });
  });

  it('returns invalid_record for a damaged record, without rejecting', async () => {
    const store = storeOverriding({
      get: () =>
        Promise.resolve({
          userId: 'user-1',
          keyPair: { privateKey: 'junk', publicKey: 42 },
        } as unknown as DeviceKeyRecord),
    });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'invalid_record',
    });
  });

  it('returns storage_unavailable when the store get rejects, without rejecting', async () => {
    const store = storeOverriding({ get: () => Promise.reject(new Error('get failed')) });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'storage_unavailable',
    });
  });

  it('refuses an empty user id without touching the store', async () => {
    const get = vi.fn();
    const store = storeOverriding({ get });
    await expect(loadDeviceSigner(store, '')).resolves.toEqual({
      ok: false,
      problem: 'invalid_user_id',
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses a reserved probe-prefixed id without touching the store', async () => {
    const get = vi.fn();
    const store = storeOverriding({ get });
    await expect(loadDeviceSigner(store, `${PROBE_ID_PREFIX}abc`)).resolves.toEqual({
      ok: false,
      problem: 'invalid_user_id',
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('reports may_be_cleared when persisted() is false', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const result = await loadDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true, false),
    });
    expect(result).toMatchObject({ ok: true, persistence: 'may_be_cleared' });
  });

  it('reports may_be_cleared when persisted() rejects', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const persistence: Persistence = {
      persist: () => Promise.resolve(true),
      persisted: () => Promise.reject(new Error('no persisted')),
    };
    const result = await loadDeviceSigner(store, 'user-1', { persistence });
    expect(result).toMatchObject({ ok: true, persistence: 'may_be_cleared' });
  });

  it('reports may_be_cleared when persisted() is missing', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const persistence = { persist: () => Promise.resolve(true) } as Persistence;
    const result = await loadDeviceSigner(store, 'user-1', { persistence });
    expect(result).toMatchObject({ ok: true, persistence: 'may_be_cleared' });
  });
});

describe('deleteDeviceKey', () => {
  it('removes the key, tells the channel exactly, and a later load is absent', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const post = vi.fn();
    const result = await deleteDeviceKey(store, 'user-1', () => ({ post, close: vi.fn() }));
    expect(result).toEqual({ ok: true });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ userId: 'user-1', deleted: true });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'absent',
    });
  });

  it('refuses an empty user id without touching the store', async () => {
    const del = vi.fn();
    const store = storeOverriding({ delete: del });
    const result = await deleteDeviceKey(store, '', () => fakeChannel());
    expect(result).toEqual({ ok: false, problem: 'invalid_user_id' });
    expect(del).not.toHaveBeenCalled();
  });

  it('refuses a reserved probe-prefixed id without touching the store', async () => {
    const del = vi.fn();
    const store = storeOverriding({ delete: del });
    const result = await deleteDeviceKey(store, `${PROBE_ID_PREFIX}abc`, () => fakeChannel());
    expect(result).toEqual({ ok: false, problem: 'invalid_user_id' });
    expect(del).not.toHaveBeenCalled();
  });

  it('returns storage_unavailable when the store delete rejects, never rejecting', async () => {
    const store = storeOverriding({ delete: () => Promise.reject(new Error('delete failed')) });
    await expect(deleteDeviceKey(store, 'user-1', () => fakeChannel())).resolves.toEqual({
      ok: false,
      problem: 'storage_unavailable',
    });
  });

  it('closes a channel it opened, after posting', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const post = vi.fn();
    const close = vi.fn();
    await deleteDeviceKey(store, 'user-1', () => ({ post, close }));
    expect(post).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('still deletes the key when the channel factory throws', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    await expect(
      deleteDeviceKey(store, 'user-1', () => {
        throw new Error('no BroadcastChannel');
      }),
    ).resolves.toEqual({ ok: true });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'absent',
    });
  });

  it('still resolves when posting fails', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    await expect(
      deleteDeviceKey(store, 'user-1', () => ({
        post: () => {
          throw new Error('post failed');
        },
        close: vi.fn(),
      })),
    ).resolves.toEqual({ ok: true });
    await expect(loadDeviceSigner(store, 'user-1')).resolves.toEqual({
      ok: false,
      problem: 'absent',
    });
  });
});

describe('canHoldDeviceKey', () => {
  it('returns true through an injected opener with a working store', async () => {
    await expect(canHoldDeviceKey(() => Promise.resolve(fakeDeviceKeyStore()))).resolves.toBe(true);
  });

  it('returns false, not a rejection, when the store opener rejects', async () => {
    await expect(canHoldDeviceKey(() => Promise.reject(new Error('no IndexedDB')))).resolves.toBe(
      false,
    );
  });
});

describe('probeDeviceKey', () => {
  it('returns true for a full round trip and leaves no probe record behind', async () => {
    const store = fakeDeviceKeyStore();
    await expect(probeDeviceKey(probeDeps({ store }))).resolves.toBe(true);
    expect(store.keys()).toEqual([]);
  });

  it('returns false when generate rejects, and leaves no record', async () => {
    const store = fakeDeviceKeyStore();
    const deps = probeDeps({ store, generate: () => Promise.reject(new Error('no generate')) });
    await expect(probeDeviceKey(deps)).resolves.toBe(false);
    expect(store.keys()).toEqual([]);
  });

  it('returns false when putIfAbsent rejects', async () => {
    const store = storeOverriding({ putIfAbsent: () => Promise.reject(new Error('put failed')) });
    await expect(probeDeviceKey(probeDeps({ store }))).resolves.toBe(false);
  });

  it('returns false when get returns nothing', async () => {
    const store = storeOverriding({ get: () => Promise.resolve(null) });
    await expect(probeDeviceKey(probeDeps({ store }))).resolves.toBe(false);
  });

  it('returns false when the returned key cannot sign, and leaves no record', async () => {
    const store = fakeDeviceKeyStore();
    const deps = probeDeps({ store, sign: () => Promise.reject(new Error('cannot sign')) });
    await expect(probeDeviceKey(deps)).resolves.toBe(false);
    expect(store.keys()).toEqual([]);
  });

  it('returns false when verification fails, and leaves no record', async () => {
    const store = fakeDeviceKeyStore();
    const deps = probeDeps({ store, verify: () => Promise.resolve(false) });
    await expect(probeDeviceKey(deps)).resolves.toBe(false);
    expect(store.keys()).toEqual([]);
  });

  it('signs the private key read back and returns false when its public half does not match', async () => {
    const other = await generateKeyPair();
    const backing = fakeDeviceKeyStore();
    const captured: { generated: CryptoKeyPair | null; readBack: CryptoKeyPair | null } = {
      generated: null,
      readBack: null,
    };
    const store: DeviceKeyStore = {
      get: async (userId) => {
        const stored = await backing.get(userId);
        if (stored === null) return null;
        const readBack = {
          privateKey: stored.keyPair.privateKey,
          publicKey: other.publicKey,
        };
        captured.readBack = readBack;
        return { userId, keyPair: readBack };
      },
      putIfAbsent: (record) => backing.putIfAbsent(record),
      delete: (userId) => backing.delete(userId),
    };
    const sign = vi.fn((key: CryptoKey, message: ReadonlyUint8Array) => signBytes(key, message));
    const verify = vi.fn(
      (
        key: CryptoKey,
        signature: Awaited<ReturnType<typeof signBytes>>,
        message: ReadonlyUint8Array,
      ) => verifySignature(key, signature, message),
    );
    const result = await probeDeviceKey(
      probeDeps({
        store,
        generate: async () => {
          const generated = await generateKeyPair();
          captured.generated = generated;
          return generated;
        },
        sign,
        verify,
      }),
    );
    const generated = captured.generated;
    const readBack = captured.readBack;
    if (generated === null || readBack === null) throw new Error('the probe did not round trip');
    const signedKey = sign.mock.calls[0]?.[0];
    expect(result).toBe(false);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(signedKey).toBe(readBack.privateKey);
    expect(signedKey).not.toBe(generated.privateKey);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]?.[0]).toBe(readBack.publicKey);
    expect(backing.keys()).toEqual([]);
  });
});

describe('the signer', () => {
  it('signs a transaction message whose signature verifies against the derived address', async () => {
    const store = fakeDeviceKeyStore();
    const created = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const signer = created.signer;
    const record = await store.get('user-1');
    if (record === null) throw new Error('no stored key');
    const publicKey = record.keyPair.publicKey;
    expect(signer.address).toBe(await getAddressFromPublicKey(publicKey));
    const transaction = compiledTransaction(signer.address);
    const [signatures] = await signer.signTransactions([transaction]);
    if (signatures === undefined) throw new Error('no signature dictionary from the signer');
    const signature = signatures[signer.address];
    if (signature === undefined) throw new Error('the signer did not sign the transaction');
    expect(await verifySignature(publicKey, signature, transaction.messageBytes)).toBe(true);
  });

  it('a signer loaded before a delete refuses to sign afterwards', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const loaded = await loadDeviceSigner(store, 'user-1');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const signer = loaded.signer;
    await deleteDeviceKey(store, 'user-1', () => fakeChannel());
    const signing = signer.signTransactions([compiledTransaction(signer.address)]);
    await expect(signing).rejects.toThrow(DeviceKeyUnavailableError);
    await expect(signing).rejects.toMatchObject({ problem: 'absent' });
  });

  it('a signer from before a delete-and-recreate refuses to sign for the new key', async () => {
    const store = fakeDeviceKeyStore();
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const old = await loadDeviceSigner(store, 'user-1');
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    await deleteDeviceKey(store, 'user-1', () => fakeChannel());
    await createDeviceSigner(store, 'user-1', { persistence: fakePersistence(true) });
    const signing = old.signer.signTransactions([compiledTransaction(old.signer.address)]);
    await expect(signing).rejects.toThrow(DeviceKeyUnavailableError);
    await expect(signing).rejects.toMatchObject({ problem: 'absent' });
  });

  it('refuses bytes that are not a compiled message and signs nothing', async () => {
    const { signer } = await readySigner();
    const sign = vi.spyOn(crypto.subtle, 'sign');
    const before = sign.mock.calls.length;
    try {
      const real = compiledTransaction(signer.address);
      const garbage = {
        ...real,
        messageBytes: new Uint8Array([0xff]) as unknown as typeof real.messageBytes,
      };
      await expect(signer.signTransactions([real, garbage])).rejects.toThrow(
        DeviceKeyCannotSignError,
      );
      expect(sign.mock.calls.length - before).toBe(1);
    } finally {
      sign.mockRestore();
    }
  });

  it('refuses a compiled message that does not name this address', async () => {
    const { signer } = await readySigner();
    const other = await generateKeyPair();
    const otherAddress = await getAddressFromPublicKey(other.publicKey);
    const sign = vi.spyOn(crypto.subtle, 'sign');
    const before = sign.mock.calls.length;
    try {
      await expect(signer.signTransactions([compiledTransaction(otherAddress)])).rejects.toThrow(
        DeviceKeyCannotSignError,
      );
      expect(sign.mock.calls.length - before).toBe(1);
    } finally {
      sign.mockRestore();
    }
  });

  it('refuses a message whose signature map names this key but whose bytes do not', async () => {
    const { signer } = await readySigner();
    const other = await generateKeyPair();
    const otherAddress = await getAddressFromPublicKey(other.publicKey);
    const spoofed = {
      ...compiledTransaction(signer.address),
      messageBytes: compiledTransaction(otherAddress).messageBytes,
    };
    const sign = vi.spyOn(crypto.subtle, 'sign');
    const before = sign.mock.calls.length;
    try {
      await expect(signer.signTransactions([spoofed])).rejects.toThrow(DeviceKeyCannotSignError);
      expect(sign.mock.calls.length - before).toBe(1);
    } finally {
      sign.mockRestore();
    }
  });

  it('names storage_unavailable when a signature cannot read the store', async () => {
    const backing = fakeDeviceKeyStore();
    let fail = false;
    const store: DeviceKeyStore = {
      get: (userId) => (fail ? Promise.reject(new Error('get failed')) : backing.get(userId)),
      putIfAbsent: (record) => backing.putIfAbsent(record),
      delete: (userId) => backing.delete(userId),
    };
    const created = await createDeviceSigner(store, 'user-1', {
      persistence: fakePersistence(true),
    });
    if (!created.ok) throw new Error('expected a device signer');
    fail = true;
    const signing = created.signer.signTransactions([compiledTransaction(created.signer.address)]);
    await expect(signing).rejects.toThrow(DeviceKeyUnavailableError);
    await expect(signing).rejects.toMatchObject({ problem: 'storage_unavailable' });
  });

  it('names mismatched_pair when the stored halves no longer belong together', async () => {
    const { store, signer } = await readySigner();
    const record = await store.get('user-1');
    if (record === null) throw new Error('no stored key');
    const other = await generateKeyPair();
    await store.delete('user-1');
    await store.putIfAbsent({
      userId: 'user-1',
      keyPair: { privateKey: record.keyPair.privateKey, publicKey: other.publicKey },
    });
    const signing = signer.signTransactions([compiledTransaction(signer.address)]);
    await expect(signing).rejects.toThrow(DeviceKeyUnavailableError);
    await expect(signing).rejects.toMatchObject({ problem: 'mismatched_pair' });
  });

  it('freezes the signer and each signature dictionary it returns', async () => {
    const { signer } = await readySigner();
    expect(Object.isFrozen(signer)).toBe(true);
    const transaction = compiledTransaction(signer.address);
    const dictionaries = await signer.signTransactions([transaction, transaction]);
    expect(dictionaries).toHaveLength(2);
    for (const dictionary of dictionaries) expect(Object.isFrozen(dictionary)).toBe(true);
  });
});
