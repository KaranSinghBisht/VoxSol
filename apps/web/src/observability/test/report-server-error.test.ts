import { describe, expect, it } from 'vitest';
import { reportServerError } from '../server/report-server-error';
import { createServerReportBudget } from '../server/server-report-budget';
import { fakeFetch, TEST_ENV } from './sentry-helpers';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const CONTEXT = { routeType: 'route', routePath: '/api/portfolio/route' };
const ALWAYS = () => true;

/** The envelope's items, parsed: header, item header, event. */
async function sentEvent(body: Promise<string> | undefined): Promise<Record<string, unknown>> {
  const lines = (await body)?.split('\n') ?? [];
  return JSON.parse(lines[2] ?? '{}') as Record<string, unknown>;
}

describe('reportServerError', () => {
  it('sends nothing without a DSN', async () => {
    const { fetch } = fakeFetch();
    await reportServerError(new Error('boom'), CONTEXT, { env: {}, fetch, allow: ALWAYS });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing past its budget', async () => {
    const { fetch } = fakeFetch();
    const deps = { env: TEST_ENV, fetch, allow: () => false };
    await reportServerError(new Error('boom'), CONTEXT, deps);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the error to the DSN's project before it returns", async () => {
    const { fetch, calls } = fakeFetch();
    await reportServerError(new TypeError('boom'), CONTEXT, {
      env: TEST_ENV,
      fetch,
      allow: ALWAYS,
    });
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
    await reportServerError(new Error('boom'), CONTEXT, { env: TEST_ENV, fetch, allow: ALWAYS });
    const header = JSON.parse((await calls[0]?.body)?.split('\n')[0] ?? '{}') as {
      trace?: { public_key?: string };
    };
    expect(header.trace?.public_key).toBe('0123456789abcdef0123456789abcdef');
  });

  it('tags where it happened and sends nothing personal', async () => {
    const { fetch, calls } = fakeFetch();
    const error = Object.assign(new Error(`no balance for ${ADDRESS}`), { digest: '1234567890' });
    await reportServerError(error, CONTEXT, { env: TEST_ENV, fetch, allow: ALWAYS });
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

describe('createServerReportBudget', () => {
  it('sends the same error from the same route once a minute', () => {
    let now = 0;
    const allow = createServerReportBudget(() => now);
    expect(allow(new Error('loop'), CONTEXT)).toBe(true);
    expect(allow(new Error('loop'), CONTEXT)).toBe(false);
    expect(allow(new Error('other'), CONTEXT)).toBe(true);
    expect(allow(new Error('loop'), { ...CONTEXT, routePath: '/api/me/route' })).toBe(true);
    now += 60_000;
    expect(allow(new Error('loop'), CONTEXT)).toBe(true);
  });

  it('sends at most 30 an hour from one instance, however different they are', () => {
    let now = 0;
    const allow = createServerReportBudget(() => now);
    let sent = 0;
    for (let index = 0; index < 100; index += 1) {
      if (allow(new Error(`error ${String(index)}`), CONTEXT)) sent += 1;
    }
    expect(sent).toBe(30);
    now += 120_000;
    expect(allow(new Error('later'), CONTEXT)).toBe(true);
  });
});
