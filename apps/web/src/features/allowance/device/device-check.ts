import type { ReadonlyUint8Array, SignatureBytes } from '@solana/kit';
import { PROBE_ID_PREFIX } from './key';
import type { DeviceKeyStore } from './store';

/**
 * A browser check for the AI allowance's device key, for a person to run on a
 * phone they mean to use: no sign-in, no wallet, no money. Each step makes its
 * own throwaway key under a probe id, which can never be a real user's, and
 * deletes it again.
 */
export type DeviceCheckName = 'verify' | 'hold' | 'sealed' | 'kept';
export type DeviceCheckResult = 'pass' | 'fail' | 'waiting';

export interface DeviceCheckDeps {
  /** canVerifySignatures(): Ed25519 verification in WebCrypto. */
  readonly canVerify: () => Promise<boolean>;
  /** canHoldDeviceKey(): make, store, read back, sign and verify, then delete. */
  readonly canHold: () => Promise<boolean>;
  readonly store: () => Promise<DeviceKeyStore>;
  /** A fresh non-extractable Ed25519 pair, as the device key is made. */
  readonly generate: () => Promise<CryptoKeyPair>;
  /** True when the private key's bytes can be exported in any form. */
  readonly exportable: (key: CryptoKey) => Promise<boolean>;
  readonly sign: (key: CryptoKey, message: ReadonlyUint8Array) => Promise<SignatureBytes>;
  readonly verify: (
    key: CryptoKey,
    signature: SignatureBytes,
    message: ReadonlyUint8Array,
  ) => Promise<boolean>;
  /** Where the reload check keeps its probe id between page loads. */
  readonly memory: { get(): string | null; set(id: string | null): void };
}

const MESSAGE = new TextEncoder().encode('voxsol-device-check');

function probeId(): string {
  return `${PROBE_ID_PREFIX}check_${crypto.randomUUID()}`;
}

async function sealed(key: CryptoKey, deps: DeviceCheckDeps): Promise<boolean> {
  return !key.extractable && !(await deps.exportable(key));
}

/** The private key cannot be copied out, as made and after a round trip through storage. */
export async function checkSealed(deps: DeviceCheckDeps): Promise<DeviceCheckResult> {
  const id = probeId();
  let store: DeviceKeyStore | null = null;
  try {
    const pair = await deps.generate();
    if (!(await sealed(pair.privateKey, deps))) return 'fail';
    store = await deps.store();
    await store.putIfAbsent({ userId: id, keyPair: pair });
    const back = await store.get(id);
    if (back === null || !(await sealed(back.keyPair.privateKey, deps))) return 'fail';
    const signature = await deps.sign(back.keyPair.privateKey, MESSAGE);
    return (await deps.verify(back.keyPair.publicKey, signature, MESSAGE)) ? 'pass' : 'fail';
  } catch {
    return 'fail';
  } finally {
    await store?.delete(id).catch(() => undefined);
  }
}

async function finishKept(id: string, deps: DeviceCheckDeps): Promise<DeviceCheckResult> {
  deps.memory.set(null);
  let store: DeviceKeyStore | null = null;
  try {
    store = await deps.store();
    const back = await store.get(id);
    if (back === null) return 'fail';
    const signature = await deps.sign(back.keyPair.privateKey, MESSAGE);
    return (await deps.verify(back.keyPair.publicKey, signature, MESSAGE)) ? 'pass' : 'fail';
  } catch {
    return 'fail';
  } finally {
    await store?.delete(id).catch(() => undefined);
  }
}

async function startKept(deps: DeviceCheckDeps): Promise<DeviceCheckResult> {
  const id = probeId();
  try {
    const store = await deps.store();
    await store.putIfAbsent({ userId: id, keyPair: await deps.generate() });
    deps.memory.set(id);
    return 'waiting';
  } catch {
    return 'fail';
  }
}

/**
 * Two page loads: the first stores a probe key and remembers its id; after a
 * reload the second finds it, signs with it, and deletes it.
 */
export function checkKept(deps: DeviceCheckDeps): Promise<DeviceCheckResult> {
  const id = deps.memory.get();
  if (id?.startsWith(PROBE_ID_PREFIX)) return finishKept(id, deps);
  return startKept(deps);
}

async function passFail(ask: () => Promise<boolean>): Promise<DeviceCheckResult> {
  try {
    return (await ask()) ? 'pass' : 'fail';
  } catch {
    return 'fail';
  }
}

/** Every check, in the order the page lists them. */
export async function runDeviceChecks(
  deps: DeviceCheckDeps,
): Promise<Record<DeviceCheckName, DeviceCheckResult>> {
  return {
    verify: await passFail(deps.canVerify),
    hold: await passFail(deps.canHold),
    sealed: await checkSealed(deps),
    kept: await checkKept(deps),
  };
}

/** A plain-text report to copy and send: the browser, then one line per check. */
export function deviceCheckReport(
  results: Record<DeviceCheckName, DeviceCheckResult>,
  userAgent: string,
  persisted: boolean | null,
): string {
  const lines = (Object.keys(results) as DeviceCheckName[]).map(
    (name) => `${name}: ${results[name]}`,
  );
  const storage = persisted === null ? 'unknown' : persisted ? 'persisted' : 'not persisted';
  return [`VoxSol device check`, userAgent, ...lines, `storage: ${storage}`].join('\n');
}
