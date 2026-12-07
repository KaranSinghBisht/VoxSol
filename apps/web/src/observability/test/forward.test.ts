import { describe, expect, it } from 'vitest';
import { otherMethod, readBody } from '../server/forward';
import { TEST_ENV } from './sentry-helpers';

describe('readBody', () => {
  it('reads a body within the limit', async () => {
    const request = new Request('https://voxsol.app/x', { method: 'POST', body: 'hello' });
    expect(new TextDecoder().decode((await readBody(request, 5)) ?? new Uint8Array())).toBe(
      'hello',
    );
  });

  it('reads an empty request as empty', async () => {
    const request = new Request('https://voxsol.app/x', { method: 'POST' });
    expect((await readBody(request, 5))?.byteLength).toBe(0);
  });

  it('refuses a body one byte over the limit', async () => {
    const request = new Request('https://voxsol.app/x', { method: 'POST', body: 'hello!' });
    expect(await readBody(request, 5)).toBeNull();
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
