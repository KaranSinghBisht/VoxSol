import { describe, expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { fetchInbox, REFUSED } from '../inbox-api';

function answering(status: number, body: unknown = { error: 'x' }) {
  return {
    getToken: () => Promise.resolve('token'),
    fetch: () => Promise.resolve(Response.json(body, { status })),
    now: () => 0,
  };
}

const read = (status: number) => fetchInbox(new AbortController().signal, answering(status));

describe('fetchInbox: a refusal is its own answer', () => {
  it.each([400, 403, 404])('a %i is a refusal, so the poll stops', async (status) => {
    await expect(read(status)).resolves.toEqual(ok(REFUSED));
  });

  it('a 401 is signed out, and a 429 or a 503 is worth trying again', async () => {
    expect((await read(401)).kind).toBe('signed-out');
    expect((await read(429)).kind).toBe('unavailable');
    expect((await read(503)).kind).toBe('unavailable');
  });
});
