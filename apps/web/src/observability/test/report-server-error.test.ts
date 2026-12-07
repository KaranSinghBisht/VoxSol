import { describe, expect, it } from 'vitest';
import { reportServerError } from '../server/report-server-error';
import { fakeFetch, TEST_ENV } from './sentry-helpers';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const CONTEXT = { routeType: 'route', routePath: '/api/portfolio/route' };

/** The envelope's items, parsed: header, item header, event. */
async function sentEvent(body: Promise<string> | undefined): Promise<Record<string, unknown>> {
  const lines = (await body)?.split('\n') ?? [];
  return JSON.parse(lines[2] ?? '{}') as Record<string, unknown>;
}

describe('reportServerError', () => {
  it('sends nothing without a DSN', async () => {
    const { fetch } = fakeFetch();
    await reportServerError(new Error('boom'), CONTEXT, {}, fetch);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the error to the DSN's project before it returns", async () => {
    const { fetch, calls } = fakeFetch();
    await reportServerError(new TypeError('boom'), CONTEXT, TEST_ENV, fetch);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toMatch(
      /^https:\/\/o123456\.ingest\.us\.sentry\.io\/api\/4507000000000001\/envelope\/\?/,
    );
    const event = await sentEvent(calls[0]?.body);
    expect(event.exception).toMatchObject({ values: [{ type: 'TypeError', value: 'boom' }] });
    expect(event.environment).toBe('production');
  });

  it("keeps the envelope header's public key intact, so Sentry files the event", async () => {
    const { fetch, calls } = fakeFetch();
    await reportServerError(new Error('boom'), CONTEXT, TEST_ENV, fetch);
    const header = JSON.parse((await calls[0]?.body)?.split('\n')[0] ?? '{}') as {
      trace?: { public_key?: string };
    };
    expect(header.trace?.public_key).toBe('0123456789abcdef0123456789abcdef');
  });

  it('tags where it happened and sends nothing personal', async () => {
    const { fetch, calls } = fakeFetch();
    const error = Object.assign(new Error(`no balance for ${ADDRESS}`), { digest: '1234567890' });
    await reportServerError(error, CONTEXT, TEST_ENV, fetch);
    const event = await sentEvent(calls[0]?.body);
    expect(event.tags).toEqual({
      route_type: 'route',
      route: '/api/portfolio/route',
      digest: '1234567890',
    });
    expect(JSON.stringify(event)).not.toContain(ADDRESS);
    expect(event).not.toHaveProperty('user');
    expect(event).not.toHaveProperty('server_name');
    expect(event).not.toHaveProperty('request');
  });
});
