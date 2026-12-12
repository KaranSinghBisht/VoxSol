import { getAddressDecoder, type Address } from '@solana/kit';
import type { AllowancePreset } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { openPresetStore, writePreset, type AllowancePresetRecord } from '../presets';
import { memoryDatabase } from './memory';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));

function record(): AllowancePresetRecord {
  const preset = {
    main: addr(1),
    device: addr(2),
    trade: { windowSlots: 1n, caps: [] },
    pay: null,
  } as AllowancePreset;
  return {
    userId: 'user-1',
    n: 0,
    id: new Uint8Array(32).fill(4),
    config: addr(3),
    device: addr(2),
    preset,
  };
}

describe('the preset store', () => {
  it('writes with strict durability, and a later read cannot change the stored id', async () => {
    const memory = memoryDatabase();
    const store = await openPresetStore(memory.factory);
    const row = record();
    expect(await writePreset(store, row)).toEqual({ ok: true });
    expect(memory.durability).toBe('strict');
    row.id[0] = 9;
    const got = await store.get('user-1');
    expect(got?.id[0]).toBe(4);
    if (got === null) throw new Error('missing preset');
    got.id[0] = 8;
    expect((await store.get('user-1'))?.id[0]).toBe(4);
  });

  it('refuses the tap when the write fails', async () => {
    const store = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new Error('full')),
    };
    expect(await writePreset(store, record())).toEqual({ ok: false, code: 'preset_unwritten' });
  });
});
