import { describe, expect, it, vi } from 'vitest';
import type { ListLoad } from '../sanctions-list';
import { createListCache, LIST_CACHE_MS, loadScreeningList } from '../server/list-cache';
import { fullList, NOW } from './refresh-helpers';

const GOOD: ListLoad = { ok: true, list: fullList(NOW) };
const NONE: ListLoad = { ok: false, reason: 'no_list' };

function clock(start = NOW) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe('createListCache', () => {
  it('reuses a good list for a minute, then reads it again', async () => {
    const time = clock();
    const load = vi.fn(() => Promise.resolve(GOOD));
    const cached = createListCache({ load, now: time.now });
    expect(await cached()).toBe(GOOD);
    time.advance(LIST_CACHE_MS - 1);
    expect(await cached()).toBe(GOOD);
    expect(load).toHaveBeenCalledTimes(1);
    time.advance(1);
    await cached();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('says "cannot say" when the list can no longer be read after its minute, never the old list', async () => {
    const time = clock();
    const load = vi.fn<() => Promise<ListLoad>>().mockResolvedValueOnce(GOOD);
    load.mockResolvedValue({ ok: false, reason: 'list_unavailable' });
    const cached = createListCache({ load, now: time.now });
    expect(await cached()).toBe(GOOD);
    time.advance(LIST_CACHE_MS);
    expect(await cached()).toEqual({ ok: false, reason: 'list_unavailable' });
    expect(await cached()).toEqual({ ok: false, reason: 'list_unavailable' });
    const throwing = createListCache({
      load: vi
        .fn<() => Promise<ListLoad>>()
        .mockResolvedValueOnce(GOOD)
        .mockRejectedValue(new Error('down')),
      now: time.now,
    });
    await throwing();
    time.advance(LIST_CACHE_MS);
    expect(await throwing()).toEqual({ ok: false, reason: 'list_unavailable' });
  });

  it('never keeps a failure: the next screening asks again', async () => {
    const load = vi.fn<() => Promise<ListLoad>>().mockResolvedValueOnce(NONE);
    load.mockResolvedValue(GOOD);
    const cached = createListCache({ load, now: clock().now });
    expect(await cached()).toEqual(NONE);
    expect(await cached()).toBe(GOOD);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('turns a loader that throws into "list_unavailable"', async () => {
    const cached = createListCache({
      load: () => Promise.reject(new Error('boom')),
      now: clock().now,
    });
    expect(await cached()).toEqual({ ok: false, reason: 'list_unavailable' });
  });

  it('shares one read between screenings that ask at the same moment', async () => {
    let finish: (load: ListLoad) => void = () => undefined;
    const load = vi.fn(() => new Promise<ListLoad>((resolve) => (finish = resolve)));
    const cached = createListCache({ load, now: clock().now });
    const both = Promise.all([cached(), cached()]);
    finish(GOOD);
    expect(await both).toEqual([GOOD, GOOD]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reads again when the clock steps back', async () => {
    const time = clock();
    const load = vi.fn(() => Promise.resolve(GOOD));
    const cached = createListCache({ load, now: time.now });
    await cached();
    time.advance(-1);
    await cached();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('loadScreeningList', () => {
  it('answers "list_unavailable" without a configured database', async () => {
    vi.stubEnv('DATABASE_URL', '');
    try {
      expect(await loadScreeningList()).toEqual({ ok: false, reason: 'list_unavailable' });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
