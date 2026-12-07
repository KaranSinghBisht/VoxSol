import { describe, expect, it, vi } from 'vitest';
import { callApi, type ApiCallDeps } from '../api-call';
import { ok, SIGNED_OUT, tooManyRequests, unavailable, type ApiOutcome } from '../api-outcome';

const NOW = Date.parse('2026-12-07T10:00:00Z');

type Answer = { kind: 'read'; body: unknown } | { kind: 'error'; status: number; body: unknown };

const readBody = (body: unknown): ApiOutcome<Answer> => ok({ kind: 'read', body });
const readError = (status: number, body: unknown): ApiOutcome<Answer> | null =>
  status === 409 || status === 404 ? ok({ kind: 'error', status, body }) : null;

function setup(response: Response) {
  const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(response));
  const deps: ApiCallDeps = {
    getToken: () => Promise.resolve('token-1'),
    fetch: fetchImpl,
    now: () => NOW,
  };
  return { deps, fetchImpl };
}

function post(deps: ApiCallDeps) {
  return callApi(
    {
      path: '/api/contacts',
      method: 'POST',
      body: { name: 'Mummy' },
      signal: new AbortController().signal,
      read: readBody,
      readError,
    },
    deps,
  );
}

describe('callApi: sending a body', () => {
  it('posts JSON with the bearer token, uncached', async () => {
    const { deps, fetchImpl } = setup(Response.json({ contact: 'stored' }, { status: 201 }));
    await expect(post(deps)).resolves.toEqual(ok({ kind: 'read', body: { contact: 'stored' } }));
    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect(path).toBe('/api/contacts');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/json' },
      body: '{"name":"Mummy"}',
      cache: 'no-store',
    });
  });

  it('sends DELETE without a body or a content type', async () => {
    const { deps, fetchImpl } = setup(Response.json({ deleted: 'c1' }));
    await callApi(
      {
        path: '/api/contacts/c1',
        method: 'DELETE',
        signal: new AbortController().signal,
        read: readBody,
      },
      deps,
    );
    const [, init] = fetchImpl.mock.calls[0] ?? [];
    expect(init?.method).toBe('DELETE');
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({ Authorization: 'Bearer token-1' });
  });
});

describe('callApi: reading an error answer', () => {
  it("hands a fixed error code to the caller's reader", async () => {
    const { deps } = setup(Response.json({ error: 'name_taken' }, { status: 409 }));
    await expect(post(deps)).resolves.toEqual(
      ok({ kind: 'error', status: 409, body: { error: 'name_taken' } }),
    );
  });

  it('gives the reader null for a body that is not JSON', async () => {
    const { deps } = setup(new Response('<html>', { status: 404 }));
    await expect(post(deps)).resolves.toEqual(ok({ kind: 'error', status: 404, body: null }));
  });

  it('falls back to the default when the reader declines', async () => {
    const { deps } = setup(
      Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '3' } }),
    );
    await expect(post(deps)).resolves.toEqual(tooManyRequests(3));
    const { deps: failing } = setup(Response.json({ error: 'x' }, { status: 500 }));
    await expect(post(failing)).resolves.toEqual(unavailable());
  });

  it('never lets the reader turn a 401 into anything but signed out', async () => {
    const { deps } = setup(Response.json({ error: 'unauthorized' }, { status: 401 }));
    const everything = () => ok<Answer>({ kind: 'error', status: 401, body: null });
    await expect(
      callApi(
        {
          path: '/api/contacts',
          signal: new AbortController().signal,
          read: readBody,
          readError: everything,
        },
        deps,
      ),
    ).resolves.toEqual(SIGNED_OUT);
  });
});
