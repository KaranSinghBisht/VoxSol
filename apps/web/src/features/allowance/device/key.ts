import {
  generateKeyPair,
  getAddressFromPublicKey,
  getCompiledTransactionMessageDecoder,
  signBytes,
  verifySignature,
  type Address,
  type ReadonlyUint8Array,
  type SignatureBytes,
} from '@solana/kit';
import { browserPersistence, persistenceWarning, type Persistence } from './persistence';
import { openDeviceKeyStore, type DeviceKeyRecord, type DeviceKeyStore } from './store';
import type {
  DeviceKeyDeleteResult,
  DeviceKeyPersistence,
  DeviceKeyProblem,
  DeviceKeySigner,
  DeviceSignerResult,
} from './status';

/**
 * The prefix every capability-probe record id starts with. It starts with two
 * underscores so it can never be a real user id, and user operations refuse
 * any id that starts with it.
 */
export const PROBE_ID_PREFIX = '__voxsol_probe_';

/** The fixed bytes the probe signs and verifies, so it proves signing works. */
const PROBE_MESSAGE = Uint8Array.of(
  0x76,
  0x6f,
  0x78,
  0x73,
  0x6f,
  0x6c,
  0x2d,
  0x64,
  0x65,
  0x76,
  0x69,
  0x63,
  0x65,
  0x2d,
  0x6b,
  0x65,
  0x79,
);

/** The pieces of the capability probe, injected so tests can fail any step. */
export interface ProbeDeps {
  readonly store: DeviceKeyStore;
  readonly generate: () => Promise<CryptoKeyPair>;
  readonly sign: (key: CryptoKey, message: ReadonlyUint8Array) => Promise<SignatureBytes>;
  readonly verify: (
    key: CryptoKey,
    signature: SignatureBytes,
    message: ReadonlyUint8Array,
  ) => Promise<boolean>;
}

/** What load and create need besides the store, injected so tests can fake persistence. */
export interface DeviceDeps {
  readonly persistence: Persistence;
}

/** The channel other tabs listen on. The message is the user id and `deleted`, nothing else. */
export interface DeviceKeyChannel {
  post(message: { userId: string; deleted: true }): void;
  close(): void;
}

/** Makes a channel, so delete can tell whether it opened it and close it after. */
export type DeviceKeyChannelFactory = () => DeviceKeyChannel;

/**
 * Thrown when a device signer is asked to sign but the stored key cannot be
 * used right now. `problem` is the code a load would return, so a later screen
 * can tell a missing key from a store that only failed for a moment.
 */
export class DeviceKeyUnavailableError extends Error {
  readonly problem: DeviceKeyProblem;

  constructor(problem: DeviceKeyProblem) {
    super('device key is unavailable');
    this.name = 'DeviceKeyUnavailableError';
    this.problem = problem;
  }
}

/**
 * Thrown when the bytes are not a compiled transaction this key is required to
 * sign. The same error covers a message that does not decode and a message
 * that decodes but does not name this address. Nothing is signed.
 */
export class DeviceKeyCannotSignError extends Error {
  constructor() {
    super('device key cannot sign this transaction');
    this.name = 'DeviceKeyCannotSignError';
  }
}

let compiledMessages: ReturnType<typeof getCompiledTransactionMessageDecoder> | undefined;

function compiledMessageDecoder(): ReturnType<typeof getCompiledTransactionMessageDecoder> {
  compiledMessages ??= getCompiledTransactionMessageDecoder();
  return compiledMessages;
}

/** Refuses anything that is not a compiled message requiring this address. */
function assertMessageRequiresSigner(messageBytes: ReadonlyUint8Array, signer: Address): void {
  let required: readonly Address[];
  try {
    const message = compiledMessageDecoder().decode(messageBytes);
    required = message.staticAccounts.slice(0, message.header.numSignerAccounts);
  } catch {
    throw new DeviceKeyCannotSignError();
  }
  if (!required.includes(signer)) throw new DeviceKeyCannotSignError();
}

/** A real `BroadcastChannel` on `voxsol-allowance`, behind the testable interface. */
export function openDeviceKeyChannel(): DeviceKeyChannel {
  const channel = new BroadcastChannel('voxsol-allowance');
  return {
    post: (message) => {
      channel.postMessage(message);
    },
    close: () => {
      channel.close();
    },
  };
}

function isValidUserId(userId: string): boolean {
  return userId !== '' && !userId.startsWith(PROBE_ID_PREFIX);
}

/**
 * The full round trip that proves this browser can hold the key: generate a
 * non-extractable pair under a fresh reserved id, store it, read it back, sign
 * a fixed message with the private key that came back, verify with the public
 * key that came back, then delete the probe record. Any step failing is false.
 */
export async function probeDeviceKey(deps: ProbeDeps): Promise<boolean> {
  let probeId: string | null = null;
  try {
    probeId = `${PROBE_ID_PREFIX}${crypto.randomUUID()}`;
    const keyPair = await deps.generate();
    await deps.store.putIfAbsent({ userId: probeId, keyPair });
    const stored = await deps.store.get(probeId);
    if (!stored) return false;
    const signature = await deps.sign(stored.keyPair.privateKey, PROBE_MESSAGE);
    return await deps.verify(stored.keyPair.publicKey, signature, PROBE_MESSAGE);
  } catch {
    return false;
  } finally {
    if (probeId !== null) {
      try {
        await deps.store.delete(probeId);
      } catch {
        // the probe already failed; a fresh random id can never be a real user id
      }
    }
  }
}

function runProbe(store: DeviceKeyStore): Promise<boolean> {
  return probeDeviceKey({
    store,
    generate: () => generateKeyPair(),
    sign: (key, message) => signBytes(key, message),
    verify: (key, signature, message) => verifySignature(key, signature, message),
  });
}

function openAndProbe(openStore: () => Promise<DeviceKeyStore>): Promise<boolean> {
  return openStore()
    .then(runProbe)
    .catch(() => false);
}

let probe: Promise<boolean> | null = null;

/** Whether this browser can hold a device key, asked once per page load. */
export function canHoldDeviceKey(openStore?: () => Promise<DeviceKeyStore>): Promise<boolean> {
  if (openStore !== undefined) return openAndProbe(openStore);
  probe ??= openAndProbe(openDeviceKeyStore);
  return probe;
}

/** A private half is a real Ed25519 signing key; a public half is a real verifying key. */
function isPrivateSigningKey(key: unknown): key is CryptoKey {
  if (!(key instanceof CryptoKey)) return false;
  if (key.type !== 'private') return false;
  if (key.algorithm.name !== 'Ed25519') return false;
  return key.usages.includes('sign');
}

function isPublicKey(key: unknown): key is CryptoKey {
  if (!(key instanceof CryptoKey)) return false;
  if (key.type !== 'public') return false;
  if (key.algorithm.name !== 'Ed25519') return false;
  return key.usages.includes('verify');
}

/** Returns the two halves of a well-shaped record, or null when the record is damaged. */
function keyPairOf(record: unknown): CryptoKeyPair | null {
  if (typeof record !== 'object' || record === null) return null;
  const pair = (record as { keyPair?: unknown }).keyPair;
  if (typeof pair !== 'object' || pair === null) return null;
  const privateKey = (pair as { privateKey?: unknown }).privateKey;
  const publicKey = (pair as { publicKey?: unknown }).publicKey;
  if (!isPrivateSigningKey(privateKey) || !isPublicKey(publicKey)) return null;
  return { privateKey, publicKey };
}

/** The export rejection a real non-extractable key gives, in browsers and in Node. */
function isInvalidAccessError(error: unknown): error is DOMException {
  return (
    error instanceof DOMException &&
    (error.name === 'InvalidAccessError' || error.name === 'InvalidAccessException')
  );
}

async function checkPrivateKey(
  key: CryptoKey,
): Promise<'nonextractable' | 'extractable' | 'invalid_record'> {
  if (key.extractable) return 'extractable';
  try {
    await crypto.subtle.exportKey('pkcs8', key);
    return 'extractable';
  } catch (error) {
    if (isInvalidAccessError(error)) return 'nonextractable';
    return 'invalid_record';
  }
}

/** The two halves belong together: the public half verifies what the private half signs. */
async function isMatchingPair(keyPair: CryptoKeyPair): Promise<boolean> {
  try {
    const signature = await signBytes(keyPair.privateKey, PROBE_MESSAGE);
    return await verifySignature(keyPair.publicKey, signature, PROBE_MESSAGE);
  } catch {
    return false;
  }
}

type LoadedKey =
  | { readonly ok: true; readonly keyPair: CryptoKeyPair; readonly address: Address }
  | { readonly ok: false; readonly problem: DeviceKeyProblem };

async function loadCurrentKey(store: DeviceKeyStore, userId: string): Promise<LoadedKey> {
  let record: DeviceKeyRecord | null;
  try {
    record = await store.get(userId);
  } catch {
    return { ok: false, problem: 'storage_unavailable' };
  }
  if (record === null) return { ok: false, problem: 'absent' };
  const keyPair = keyPairOf(record);
  if (keyPair === null) return { ok: false, problem: 'invalid_record' };
  const privateKey = await checkPrivateKey(keyPair.privateKey);
  if (privateKey === 'extractable') return { ok: false, problem: 'extractable' };
  if (privateKey === 'invalid_record') return { ok: false, problem: 'invalid_record' };
  if (!(await isMatchingPair(keyPair))) return { ok: false, problem: 'mismatched_pair' };
  let address: Address;
  try {
    address = await getAddressFromPublicKey(keyPair.publicKey);
  } catch {
    return { ok: false, problem: 'unsupported' };
  }
  return { ok: true, keyPair, address };
}

async function askPersist(persistence: Persistence): Promise<DeviceKeyPersistence> {
  try {
    return persistenceWarning(await persistence.persist());
  } catch {
    return 'may_be_cleared';
  }
}

async function checkPersisted(persistence: Persistence): Promise<DeviceKeyPersistence> {
  try {
    return persistenceWarning(await persistence.persisted());
  } catch {
    return 'may_be_cleared';
  }
}

function deviceKeySigner(store: DeviceKeyStore, userId: string, address: Address): DeviceKeySigner {
  return Object.freeze({
    address,
    signTransactions: async (transactions) => {
      const current = await loadCurrentKey(store, userId);
      if (!current.ok) throw new DeviceKeyUnavailableError(current.problem);
      if (current.address !== address) throw new DeviceKeyUnavailableError('absent');
      const messages = transactions.map((transaction) => transaction.messageBytes);
      for (const messageBytes of messages) assertMessageRequiresSigner(messageBytes, address);
      return Promise.all(
        messages.map(async (messageBytes) => {
          const signature = await signBytes(current.keyPair.privateKey, messageBytes);
          return Object.freeze({ [address]: signature });
        }),
      );
    },
  });
}

/**
 * Loads the user's key from the store, refuses a malformed, exportable or
 * mismatched one, and returns a signer that re-checks the store on every use.
 */
export async function loadDeviceSigner(
  store: DeviceKeyStore,
  userId: string,
  deps: DeviceDeps = { persistence: browserPersistence },
): Promise<DeviceSignerResult> {
  if (!isValidUserId(userId)) return { ok: false, problem: 'invalid_user_id' };
  const loaded = await loadCurrentKey(store, userId);
  if (!loaded.ok) return loaded;
  return {
    ok: true,
    signer: deviceKeySigner(store, userId, loaded.address),
    persistence: await checkPersisted(deps.persistence),
  };
}

/**
 * Generates the one key per user and stores it atomically. Whatever the store
 * answers, the key loaded back is the only key: two tabs creating at once both
 * end on the same address, never a signer for a key that is no longer stored.
 */
export async function createDeviceSigner(
  store: DeviceKeyStore,
  userId: string,
  deps: DeviceDeps = { persistence: browserPersistence },
): Promise<DeviceSignerResult> {
  if (!isValidUserId(userId)) return { ok: false, problem: 'invalid_user_id' };
  let keyPair: CryptoKeyPair;
  try {
    keyPair = await generateKeyPair();
  } catch {
    return { ok: false, problem: 'unsupported' };
  }
  let outcome: 'stored' | 'exists';
  try {
    outcome = await store.putIfAbsent({ userId, keyPair });
  } catch {
    return { ok: false, problem: 'storage_unavailable' };
  }
  const loaded = await loadDeviceSigner(store, userId, deps);
  if (!loaded.ok) {
    if (outcome === 'stored' && loaded.problem === 'absent') {
      return { ok: false, problem: 'storage_unavailable' };
    }
    return loaded;
  }
  if (outcome === 'exists') return loaded;
  return { ok: true, signer: loaded.signer, persistence: await askPersist(deps.persistence) };
}

/**
 * Deletes the user's key and reports whether it actually did. The store is the
 * only thing that must succeed; telling other tabs is best effort, and a
 * channel this call opened is closed.
 */
export async function deleteDeviceKey(
  store: DeviceKeyStore,
  userId: string,
  open: DeviceKeyChannelFactory = openDeviceKeyChannel,
): Promise<DeviceKeyDeleteResult> {
  if (!isValidUserId(userId)) return { ok: false, problem: 'invalid_user_id' };
  try {
    await store.delete(userId);
  } catch {
    return { ok: false, problem: 'storage_unavailable' };
  }
  let channel: DeviceKeyChannel | null = null;
  try {
    channel = open();
    channel.post({ userId, deleted: true });
  } catch {
    // the key is gone; other tabs will see it absent on their next load
  } finally {
    if (channel !== null) {
      try {
        channel.close();
      } catch {
        // best effort
      }
    }
  }
  return { ok: true };
}
