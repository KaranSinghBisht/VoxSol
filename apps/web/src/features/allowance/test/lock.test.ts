import { describe, expect, it } from 'vitest';
import { allowanceLock } from '../gate/lock';
import { memoryLocks } from './memory';

describe('the allowance lock', () => {
  it('is unavailable when the browser has no LockManager', async () => {
    expect(await allowanceLock(null, 'user', () => Promise.resolve(1))).toEqual({
      ok: false,
      code: 'locks_unavailable',
    });
    expect(await allowanceLock(undefined, 'user', () => Promise.resolve(1))).toEqual({
      ok: false,
      code: 'locks_unavailable',
    });
  });

  it('treats a SecurityError as unavailable and lets any other error through', async () => {
    const blocked = {
      request: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    } as unknown as LockManager;
    expect(await allowanceLock(blocked, 'user', () => Promise.resolve(1))).toEqual({
      ok: false,
      code: 'locks_unavailable',
    });
    const broken = {
      request: () => {
        throw new Error('boom');
      },
    } as unknown as LockManager;
    await expect(allowanceLock(broken, 'user', () => Promise.resolve(1))).rejects.toThrow('boom');
  });

  it('tells the second tab the name is busy and does not queue', async () => {
    const locks = memoryLocks();
    let release: () => void = () => undefined;
    const first = allowanceLock(
      locks,
      'user',
      () =>
        new Promise<string>((resolve) => {
          release = () => {
            resolve('first');
          };
        }),
    );
    await Promise.resolve();
    expect(await allowanceLock(locks, 'user', () => Promise.resolve('second'))).toEqual({
      ok: false,
      code: 'busy',
    });
    release();
    expect(await first).toEqual({ ok: true, value: 'first' });
    expect(await allowanceLock(locks, 'user', () => Promise.resolve('third'))).toEqual({
      ok: true,
      value: 'third',
    });
  });
});
