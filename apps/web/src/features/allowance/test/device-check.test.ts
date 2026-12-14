import { generateKeyPair, signBytes, verifySignature } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import {
  checkKept,
  checkSealed,
  deviceCheckReport,
  runDeviceChecks,
  type DeviceCheckDeps,
} from '../device/device-check';
import { PROBE_ID_PREFIX } from '../device/key';
import { fakeDeviceKeyStore } from './fake-idb';

async function exportable(key: CryptoKey): Promise<boolean> {
  try {
    await crypto.subtle.exportKey('pkcs8', key);
    return true;
  } catch {
    return false;
  }
}

function depsWith(patch: Partial<DeviceCheckDeps> = {}) {
  const store = fakeDeviceKeyStore();
  let remembered: string | null = null;
  const deps: DeviceCheckDeps = {
    canVerify: () => Promise.resolve(true),
    canHold: () => Promise.resolve(true),
    store: () => Promise.resolve(store),
    generate: () => generateKeyPair(),
    exportable,
    sign: (key, message) => signBytes(key, message),
    verify: (key, signature, message) => verifySignature(key, signature, message),
    memory: {
      get: () => remembered,
      set: (id) => {
        remembered = id;
      },
    },
    ...patch,
  };
  return { deps, store, remembered: () => remembered };
}

describe('the device check', () => {
  it('passes a browser that can hold the key, and finishes the reload check on the next run', async () => {
    const { deps, store, remembered } = depsWith();
    const first = await runDeviceChecks(deps);
    expect(first).toEqual({ verify: 'pass', hold: 'pass', sealed: 'pass', kept: 'waiting' });
    expect(remembered()?.startsWith(PROBE_ID_PREFIX)).toBe(true);
    expect(store.keys()).toEqual([remembered()]);
    const second = await runDeviceChecks(deps);
    expect(second.kept).toBe('pass');
    expect(store.keys()).toEqual([]);
    expect(remembered()).toBeNull();
  });

  it('fails a key that is extractable as made', async () => {
    const { deps, store } = depsWith({
      generate: () => crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']),
    });
    expect(await checkSealed(deps)).toBe('fail');
    expect(store.keys()).toEqual([]);
  });

  it('fails a key whose bytes come out after the round trip through storage', async () => {
    let calls = 0;
    const { deps, store } = depsWith({
      exportable: () => {
        calls += 1;
        return Promise.resolve(calls > 1);
      },
    });
    expect(await checkSealed(deps)).toBe('fail');
    expect(store.keys()).toEqual([]);
  });

  it('fails the reload check when the key did not survive, and forgets it', async () => {
    const { deps, remembered } = depsWith();
    deps.memory.set(`${PROBE_ID_PREFIX}check_gone`);
    expect(await checkKept(deps)).toBe('fail');
    expect(remembered()).toBeNull();
  });

  it('never touches the key of a real user, even when its id is the one remembered', async () => {
    const { deps, store } = depsWith();
    await store.putIfAbsent({ userId: 'a-real-user-id', keyPair: await generateKeyPair() });
    deps.memory.set('a-real-user-id');
    expect(await checkKept(deps)).toBe('waiting');
    expect(await store.get('a-real-user-id')).not.toBeNull();
    expect(store.keys().filter((id) => !id.startsWith(PROBE_ID_PREFIX))).toEqual([
      'a-real-user-id',
    ]);
  });

  it('counts a check that throws as failed', async () => {
    const { deps } = depsWith({ canVerify: () => Promise.reject(new Error('no webcrypto')) });
    expect((await runDeviceChecks(deps)).verify).toBe('fail');
  });

  it('reports the browser, each check and the storage promise', () => {
    const report = deviceCheckReport(
      { verify: 'pass', hold: 'pass', sealed: 'fail', kept: 'waiting' },
      'Agent/1.0',
      false,
    );
    expect(report).toBe(
      [
        'VoxSol device check',
        'Agent/1.0',
        'verify: pass',
        'hold: pass',
        'sealed: fail',
        'kept: waiting',
        'storage: not persisted',
      ].join('\n'),
    );
  });
});
