import { describe, expect, it, vi } from 'vitest';
import { createSendApi } from '../send-api';

const PLAN = {
  intent: {
    type: 'send',
    contact: 'Mummy',
    token: 'SOL',
    amount: { value: '0.05', unit: 'token' },
  },
  wallet: '1'.repeat(32),
  bookChange: 1,
  language: 'en',
} as const;

function apiWith(replies: (Response | Error)[]) {
  const keys: (string | null)[] = [];
  const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    const reply = replies.shift() ?? new Error('no reply scripted');
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  });
  let made = 0;
  const newKey = () => {
    made += 1;
    return `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`;
  };
  const deps = {
    getToken: () => Promise.resolve('token'),
    fetch: fetch as typeof globalThis.fetch,
  };
  return { api: createSendApi(deps, new AbortController().signal, newKey), fetch, keys };
}

const busy = () =>
  Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Retry-After': '30' } });

describe('the plan’s Idempotency-Key', () => {
  it('sends a fresh key with each plan, and none with the other routes', async () => {
    const { api, keys } = apiWith([busy(), busy(), busy()]);
    await api.plan(PLAN);
    await api.plan(PLAN);
    await api.cancel('00000000-0000-4000-8000-000000000009');
    expect(keys).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
      null,
    ]);
  });

  it('asks once more with the same key when no answer came back, and never a third time', async () => {
    const { api, keys } = apiWith([new TypeError('Failed to fetch'), new TypeError('again')]);
    expect((await api.plan(PLAN)).kind).toBe('unavailable');
    expect(keys).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000001',
    ]);
  });

  it('does not ask again after an answer, even one saying to come back later', async () => {
    const { api, fetch } = apiWith([busy()]);
    expect(await api.plan(PLAN)).toEqual({ kind: 'ok', value: { kind: 'not_available' } });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
