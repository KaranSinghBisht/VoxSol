import { describe, expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { declineRequest, fetchInbox, REFUSED } from '../inbox-api';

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

describe('declineRequest', () => {
  const ID = '00000000-0000-4000-8000-0000000000a1';
  const decline = (status: number, body: unknown) =>
    declineRequest(ID, new AbortController().signal, answering(status, body));

  it('calls a request gone only on the server’s own answer that it is', async () => {
    expect(await decline(409, { error: 'request_gone' })).toBe('gone');
    expect(await decline(409, { error: 'request_paid' })).toBe('failed');
    expect(await decline(500, { error: 'request_gone' })).toBe('failed');
    expect(await decline(409, 'request_gone')).toBe('failed');
  });

  it('calls it declined only on an answer it can read', async () => {
    expect(await decline(200, {})).toBe('failed');
  });
});
