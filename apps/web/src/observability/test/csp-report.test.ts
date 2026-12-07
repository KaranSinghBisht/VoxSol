import { describe, expect, it, vi } from 'vitest';
import { handleCspReport } from '../server/csp-report';
import { readViolations } from '../server/csp-violation';
import { clientRefuses, fakeFetch, TEST_ENV, UNLIMITED } from './sentry-helpers';

const SECURITY_URL =
  'https://o123456.ingest.us.sentry.io/api/4507000000000001/security/?sentry_key=0123456789abcdef0123456789abcdef&sentry_environment=production';
const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const POLICY = "default-src 'self'; script-src 'nonce-q2dVb3hTb2xOb25jZTEyMw=='";

const LEGACY = {
  'csp-report': {
    'document-uri': `https://voxsol.app/en?address=${ADDRESS}#top`,
    referrer: 'https://voxsol.app/hi?x=1',
    'blocked-uri': 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=x',
    'violated-directive': 'script-src-elem',
    'effective-directive': 'script-src-elem',
    'original-policy': POLICY,
    'script-sample': `send to ${ADDRESS}`,
    'line-number': 12,
    'something-else': 'dropped',
  },
};

/** What Chrome sends to report-to: a batch, which also holds other kinds of report. */
const BATCH = [
  {
    type: 'csp-violation',
    url: 'https://voxsol.app/en?a=1',
    user_agent: 'Mozilla/5.0 (Test)',
    body: {
      documentURL: 'https://voxsol.app/en?a=1',
      blockedURL: 'https://new.privy.example/x?token=abc',
      effectiveDirective: 'connect-src',
      originalPolicy: POLICY,
      disposition: 'enforce',
      statusCode: 200,
      lineNumber: '7',
    },
  },
  { type: 'deprecation', url: 'https://voxsol.app/en', body: { id: 'x' } },
];

function post(body: string, contentType: string): Request {
  return new Request('https://voxsol.app/api/monitoring/csp', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body,
  });
}

describe('readViolations', () => {
  it('cleans a report-uri report: no query, fragment, address, policy or unknown field', () => {
    expect(readViolations('application/csp-report', LEGACY)).toEqual([
      {
        'csp-report': {
          'document-uri': 'https://voxsol.app/en',
          referrer: 'https://voxsol.app/hi',
          'blocked-uri': 'https://challenges.cloudflare.com/turnstile/v0/api.js',
          'effective-directive': 'script-src-elem',
          'violated-directive': 'script-src-elem',
          'script-sample': 'send to [address]',
          'line-number': 12,
        },
      },
    ]);
  });

  it("turns a Reporting API batch's CSP violations into legacy reports, without the user agent", () => {
    expect(readViolations('application/reports+json', BATCH)).toEqual([
      {
        'csp-report': {
          'document-uri': 'https://voxsol.app/en',
          'blocked-uri': 'https://new.privy.example/x',
          'effective-directive': 'connect-src',
          'violated-directive': 'connect-src',
          disposition: 'enforce',
          'line-number': 7,
          'status-code': 200,
        },
      },
    ]);
  });

  it.each([
    ['nothing', 'application/csp-report', undefined],
    ['a report without its key', 'application/csp-report', { other: {} }],
    ['a batch with no violation', 'application/reports+json', [BATCH[1]]],
    ['a batch that is too long', 'application/reports+json', Array(51).fill(BATCH[0])],
  ])('refuses %s', (_, contentType, json) => {
    expect(readViolations(contentType, json)).toBeNull();
  });
});

describe('handleCspReport', () => {
  it('answers 404 without a DSN and sends nothing', async () => {
    const { fetch } = fakeFetch();
    const request = post(JSON.stringify(LEGACY), 'application/csp-report');
    const response = await handleCspReport(request, { env: {}, fetch });
    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forwards a report-uri report to the project's security endpoint as a legacy report", async () => {
    const { fetch, calls } = fakeFetch(() => new Response(null, { status: 201 }));
    const request = post(JSON.stringify(LEGACY), 'application/csp-report; charset=utf-8');
    const response = await handleCspReport(request, { env: TEST_ENV, fetch, budget: UNLIMITED });
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe(SECURITY_URL);
    expect(calls[0]?.init.headers).toEqual({ 'Content-Type': 'application/csp-report' });
    const sent = (await calls[0]?.body) ?? '';
    for (const secret of [ADDRESS, 'nonce-', '?onload']) expect(sent).not.toContain(secret);
  });

  it("forwards Chrome's Reporting API batch, converted, so report-to isn't lost", async () => {
    const { fetch, calls } = fakeFetch();
    const request = post(JSON.stringify(BATCH), 'application/reports+json');
    const response = await handleCspReport(request, { env: TEST_ENV, fetch, budget: UNLIMITED });
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.headers).toEqual({ 'Content-Type': 'application/csp-report' });
    const sent = JSON.parse((await calls[0]?.body) ?? '{}') as Record<string, unknown>;
    expect(Object.keys(sent)).toEqual(['csp-report']);
    expect(JSON.stringify(sent)).not.toMatch(/Mozilla|token=|originalPolicy/);
  });

  it('passes on at most 3 violations from one batch', async () => {
    const { fetch, calls } = fakeFetch();
    const request = post(JSON.stringify(Array(10).fill(BATCH[0])), 'application/reports+json');
    await handleCspReport(request, { env: TEST_ENV, fetch, budget: UNLIMITED });
    expect(calls).toHaveLength(3);
  });

  it('refuses other content types', async () => {
    const { fetch } = fakeFetch();
    const response = await handleCspReport(post('{}', 'text/plain'), {
      env: TEST_ENV,
      fetch,
      budget: UNLIMITED,
    });
    expect(response.status).toBe(415);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a report over 64 KB', async () => {
    const { fetch } = fakeFetch();
    const large = JSON.stringify({ 'csp-report': { sample: 'x'.repeat(64_001) } });
    const response = await handleCspReport(post(large, 'application/csp-report'), {
      env: TEST_ENV,
      fetch,
      budget: UNLIMITED,
    });
    expect(response.status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers 429 from the sender's budget before reading the body", async () => {
    const { fetch } = fakeFetch();
    const request = post(JSON.stringify(LEGACY), 'application/csp-report');
    const response = await handleCspReport(request, {
      env: TEST_ENV,
      fetch,
      budget: clientRefuses(4),
    });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('4');
    expect(request.bodyUsed).toBe(false);
  });

  it("charges the instance one unit for each violation it forwards, and stops when it's spent", async () => {
    const { fetch, calls } = fakeFetch();
    let left = 2;
    const forward = vi.fn(() =>
      (left -= 1) >= 0 ? { ok: true as const } : { ok: false as const, retryAfterSeconds: 60 },
    );
    const budget = { client: UNLIMITED.client, forward };
    const batch = JSON.stringify(Array(3).fill(BATCH[0]));
    await handleCspReport(post(batch, 'application/reports+json'), {
      env: TEST_ENV,
      fetch,
      budget,
    });
    expect(forward).toHaveBeenCalledTimes(3);
    expect(calls).toHaveLength(2);
    const response = await handleCspReport(post(batch, 'application/reports+json'), {
      env: TEST_ENV,
      fetch,
      budget,
    });
    expect(response.status).toBe(429);
    expect(calls).toHaveLength(2);
  });

  it('charges the instance nothing for a report it refuses', async () => {
    const { fetch } = fakeFetch();
    const forward = vi.fn(() => ({ ok: true as const }));
    const budget = { client: UNLIMITED.client, forward };
    await handleCspReport(post('not json', 'application/csp-report'), {
      env: TEST_ENV,
      fetch,
      budget,
    });
    expect(forward).not.toHaveBeenCalled();
  });
});
