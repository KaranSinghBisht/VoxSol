import { describe, expect, it, vi } from 'vitest';
import type { ApiCallDeps } from '@/features/auth/api-call';
import { CLAIM_DEADLINE_MS } from '../gate/constants';
import { claimAsk } from '../spend/offer-post';

function caller(fetchImpl: typeof fetch): ApiCallDeps {
  return {
    getToken: () => Promise.resolve('token'),
    fetch: fetchImpl,
    deadlineMs: 1_000,
  };
}

function json(status: number, body: unknown): typeof fetch {
  return () => Promise.resolve(Response.json(body, { status }));
}

const live = new AbortController().signal;

describe('claimAsk', () => {
  it('reads claimed and already from a 200', async () => {
    let path = '';
    let tokenSeen = false;
    const fetchImpl: typeof fetch = (input) => {
      if (typeof input === 'string') path = input;
      else if (input instanceof URL) path = input.href;
      else path = input.url;
      return Promise.resolve(Response.json({ outcome: 'claimed' }));
    };
    const deps: ApiCallDeps = {
      getToken: () => {
        tokenSeen = true;
        return Promise.resolve('token');
      },
      fetch: fetchImpl,
      deadlineMs: 1_000,
    };
    expect(await claimAsk('ask', 'sig', '1', null, live, deps)).toBe('claimed');
    expect(path).toBe('/api/allowance/claim');
    expect(tokenSeen).toBe(true);
    expect(
      await claimAsk('ask', 'sig', '1', null, live, caller(json(200, { outcome: 'already' }))),
    ).toBe('already');
  });

  it('treats a 4xx error code as refused', async () => {
    const cases = [
      [409, 'request_gone'],
      [409, 'request_paused'],
      [400, 'invalid_request'],
    ] as const;
    for (const [status, error] of cases) {
      expect(await claimAsk('ask', 'sig', '1', null, live, caller(json(status, { error })))).toBe(
        'refused',
      );
    }
  });

  it('treats a missing answer as lost', async () => {
    const fetches: (typeof fetch)[] = [
      json(500, { error: 'down' }),
      json(503, { error: 'down' }),
      json(429, { error: 'later' }),
      json(401, { error: 'no' }),
      () => Promise.reject(new Error('timed out')),
      json(200, { outcome: 'nope' }),
      json(400, { error: 1 }),
    ];
    for (const fetchImpl of fetches) {
      expect(await claimAsk('ask', 'sig', '1', null, live, caller(fetchImpl))).toBe('lost');
    }
    const ended = new AbortController();
    ended.abort();
    expect(
      await claimAsk(
        'ask',
        'sig',
        '1',
        null,
        ended.signal,
        caller(json(200, { outcome: 'claimed' })),
      ),
    ).toBe('lost');
  });

  it('gives up at CLAIM_DEADLINE_MS when the caller sets no deadline of its own', async () => {
    vi.useFakeTimers();
    try {
      const started = Date.now();
      let stoppedAfter: number | null = null;
      const fetchImpl: typeof fetch = (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            stoppedAfter = Date.now() - started;
            reject(new Error('aborted'));
          });
        });
      const answer = claimAsk('ask', 'sig', '1', null, live, {
        getToken: () => Promise.resolve('token'),
        fetch: fetchImpl,
      });
      await vi.advanceTimersByTimeAsync(CLAIM_DEADLINE_MS - 1);
      expect(stoppedAfter).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(stoppedAfter).toBe(CLAIM_DEADLINE_MS);
      expect(await answer).toBe('lost');
    } finally {
      vi.useRealTimers();
    }
  });
});
