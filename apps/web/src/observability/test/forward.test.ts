import { describe, expect, it } from 'vitest';
import { otherMethod } from '../server/forward';
import { readBody } from '../server/read-body';
import { TEST_ENV } from './sentry-helpers';

const NEVER = new AbortController().signal;

function post(body?: BodyInit): Request {
  return new Request('https://voxsol.app/x', {
    method: 'POST',
    ...(body === undefined ? {} : { body }),
    ...({ duplex: 'half' } as RequestInit),
  });
}

describe('readBody', () => {
  it('reads a body within the limit', async () => {
    const body = await readBody(post('hello'), 5, NEVER);
    expect(body instanceof Uint8Array ? new TextDecoder().decode(body) : body).toBe('hello');
  });

  it('reads an empty request as empty', async () => {
    expect(await readBody(post(), 5, NEVER)).toEqual(new Uint8Array(0));
  });

  it('refuses a body one byte over the limit', async () => {
    expect(await readBody(post('hello!'), 5, NEVER)).toBe('too_large');
  });

  it('gives up on a body still arriving at the deadline, and cancels it', async () => {
    let cancelled = false;
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const deadline = new AbortController();
    const reading = readBody(post(stalled), 100, deadline.signal);
    deadline.abort();
    expect(await reading).toBe('timed_out');
    expect(cancelled).toBe(true);
  });

  it('reads nothing once the deadline has passed', async () => {
    expect(await readBody(post('hello'), 5, AbortSignal.abort())).toBe('timed_out');
  });
});

describe('otherMethod', () => {
  it('answers like an unknown /api path when reporting is off', async () => {
    const response = otherMethod({});
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 405 in JSON, naming POST, when reporting is on', async () => {
    const response = otherMethod(TEST_ENV);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(await response.json()).toEqual({ error: 'method_not_allowed' });
  });
});
