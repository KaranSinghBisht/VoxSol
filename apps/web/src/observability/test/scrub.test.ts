import type { ErrorEvent } from '@sentry/core';
import { describe, expect, it } from 'vitest';
import { COLLECT_NOTHING, scrubBreadcrumb, scrubEvent, scrubJson, scrubText } from '../scrub';
import { scrubFrameText } from '../scrub-text';

// Placeholders in the right shapes, none of them real.
const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const JWT = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJkaWQ6cHJpdnk6MTIzIn0.c2lnbmF0dXJlX3BsYWNlaG9sZGVy';
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const HEX_KEY = '0123456789abcdef0123456789abcdef';
const SIGNATURE = '5'.repeat(30) + 'VoxSoLPlaceHoLderSignatureThatIsLongerThanAnAddress1234567';
const BASE64URL = 'AYqLAAIncDE2ZjdhNGM5ZmU2YjQ0NTY5OWU0MDJlYjBhNzk1ZTk3MXAxMA';
const PRIVY_ID = 'did:privy:cmx5lad1k011p0gl5c9nqdy0i';

describe('scrubText', () => {
  it.each([
    ['a Solana address', `balance failed for ${ADDRESS}`, 'balance failed for [address]'],
    ['an address in a path', `/wallet/${ADDRESS}/tokens`, '/wallet/[address]/tokens'],
    ['a JWT', `token ${JWT} expired`, 'token [token] expired'],
    ['a bearer header', 'Authorization: Bearer abc.def-ghi', 'Authorization: Bearer [token]'],
    ['a UUID key', `key ${UUID} refused`, 'key [key] refused'],
    ['32 hex digits', `key=${HEX_KEY}`, 'key=[key]'],
    ['a long base58 signature', `sig ${SIGNATURE}`, 'sig [key]'],
    ['a base64url token', `upstash ${BASE64URL} rejected`, 'upstash [key] rejected'],
    ['a Privy user ID', `no wallet for ${PRIVY_ID}`, 'no wallet for [user]'],
    ['an email address', 'no invite for someone+tag@example.com', 'no invite for [email]'],
    ['an email before a full stop', 'No invite for name@example.com.', 'No invite for [email].'],
    ['an encoded email', 'GET /invite/name%40example.com', 'GET /invite/[email]'],
    ['an email with a hyphenated last label', 'sent to a@b.app-x today', 'sent to [email] today'],
    ['an email in a longer domain', 'to x@mail.example.co.in, then', 'to [email], then'],
  ])('replaces %s', (_, text, expected) => {
    expect(scrubText(text)).toBe(expected);
  });

  it('removes the query and fragment of a URL, whatever they hold', () => {
    expect(scrubText('GET https://voxsol.app/api/portfolio?address=abc&currency=INR failed')).toBe(
      'GET https://voxsol.app/api/portfolio failed',
    );
    expect(scrubText('/api/portfolio?address=x#top')).toBe('/api/portfolio');
    expect(scrubText('https://voxsol.app?x=1')).toBe('https://voxsol.app');
  });

  it('leaves ordinary messages and package paths alone', () => {
    for (const text of [
      "TypeError: Cannot read properties of undefined (reading 'map')",
      'Is this right? Yes.',
      '/_next/static/chunks/turbopack-2u1d16houkiyo.js',
      '/node_modules/.pnpm/next@16.4.6_react@19.3.1/node_modules/next/dist/server.js',
    ]) {
      expect(scrubText(text)).toBe(text);
    }
  });

  it('drops a long string with nowhere to cut but inside it', () => {
    expect(scrubText(`${'a'.repeat(50_000)}@${'1.'.repeat(20_000)}`)).toBe('...');
  });

  // 4,086 characters of words, then the token across the 4,096th: a plain
  // cut would keep its first 10 characters, too few for any rule to see.
  const PREFIX = 'a '.repeat(2_043);
  it.each([
    ['an address', ADDRESS],
    ['an email', 'someone.with.a.long.name@example.com'],
    ['a JWT', JWT],
    ['a UUID', UUID],
  ])('cuts before %s that straddles the limit, keeping none of it', (_, token) => {
    const scrubbed = scrubText(`${PREFIX}${token} and more`);
    expect(scrubbed).toBe(`${PREFIX}...`);
    expect(scrubbed).not.toContain(token.slice(0, 10));
  });

  it('keeps a word that ends right at the limit', () => {
    const text = `${'a '.repeat(2_047)}ab rest`;
    expect(scrubText(text)).toBe(`${'a '.repeat(2_047)}ab...`);
  });
});

describe('scrubFrameText', () => {
  it('keeps long function and chunk names readable', () => {
    for (const name of [
      'handlePortfolioRequestWithTheSharedBudgetAndCache',
      '/var/task/apps/web/.next/server/chunks/ssr/[root-of-the-server]__0123456789abcdef0123456789abcdef._.js',
    ]) {
      expect(scrubFrameText(name)).toBe(name);
    }
  });

  it('still removes addresses, emails, tokens and queries', () => {
    expect(scrubFrameText(`https://voxsol.app/x/${ADDRESS}.js?dpl=dpl_1`)).toBe(
      'https://voxsol.app/x/[address].js',
    );
    expect(scrubFrameText(`at name@example.com ${JWT}`)).toBe('at [email] [token]');
  });
});

describe('scrubJson', () => {
  it('scrubs keys and strings at any depth and keeps other values', () => {
    expect(scrubJson({ a: [{ b: ADDRESS }], [ADDRESS]: 1, ok: true, none: null })).toEqual({
      a: [{ b: '[address]' }],
      '[address]': 1,
      ok: true,
      none: null,
    });
  });

  it('scrubs fields named like Sentry identifiers when they are not at their own place', () => {
    const nested = { extra: { release: ADDRESS, sdk: { name: ADDRESS }, debug_meta: HEX_KEY } };
    expect(JSON.stringify(scrubJson(nested))).not.toMatch(new RegExp(`${ADDRESS}|${HEX_KEY}`));
  });

  it('walks each object once, so cycles end and shared objects are marked', () => {
    // Four ways back to itself at every level: without a visited set, 4^12 paths.
    const node: Record<string, unknown> = { text: ADDRESS };
    for (const key of ['a', 'b', 'c', 'd']) node[key] = node;
    expect(scrubJson(node)).toEqual({
      text: '[address]',
      a: '[repeated]',
      b: '[repeated]',
      c: '[repeated]',
      d: '[repeated]',
    });
  });

  it('drops functions and anything nested too deep', () => {
    let deep: unknown = ADDRESS;
    for (let level = 0; level < 20; level += 1) deep = { deep };
    expect(JSON.stringify(scrubJson(deep))).not.toContain(ADDRESS);
    expect(scrubJson({ run: () => ADDRESS })).toEqual({ run: undefined });
  });
});

describe('scrubEvent', () => {
  const event: ErrorEvent = {
    type: undefined,
    event_id: HEX_KEY,
    release: 'a'.repeat(40),
    message: `failed for ${ADDRESS}`,
    user: { id: PRIVY_ID, email: 'someone@example.com', ip_address: '203.0.113.9' },
    server_name: 'ip-10-0-0-1',
    contexts: { trace: { trace_id: HEX_KEY, span_id: 'abcdef0123456789' }, app: { k: ADDRESS } },
    request: {
      url: `https://voxsol.app/api/portfolio?address=${ADDRESS}`,
      method: 'GET',
      headers: { authorization: `Bearer ${JWT}`, cookie: 'privy-token=x' },
      cookies: { 'privy-token': JWT },
      query_string: `address=${ADDRESS}`,
      data: { secret: true },
    },
    exception: {
      values: [
        {
          type: 'Error',
          value: `Privy said ${JWT}`,
          stacktrace: {
            frames: [
              {
                filename: 'https://voxsol.app/_next/static/chunks/a.js?dpl=dpl_123',
                function: 'handlePortfolioRequestWithTheSharedBudgetAndCache',
              },
            ],
          },
        },
      ],
    },
    breadcrumbs: [{ category: 'fetch', data: { url: `/api/portfolio?address=${ADDRESS}` } }],
  };
  const scrubbed = scrubEvent(event);
  const sent = JSON.stringify(scrubbed);

  it('sends no user and no server name', () => {
    expect(scrubbed).not.toHaveProperty('user');
    expect(scrubbed).not.toHaveProperty('server_name');
  });

  it("keeps only the request's method and its URL without the query", () => {
    expect(scrubbed.request).toEqual({ url: 'https://voxsol.app/api/portfolio', method: 'GET' });
  });

  it('carries no token, address, user ID, cookie or deployment query anywhere', () => {
    for (const secret of [
      ADDRESS,
      JWT,
      PRIVY_ID,
      'privy-token',
      'dpl_123',
      'someone@example.com',
    ]) {
      expect(sent).not.toContain(secret);
    }
  });

  it("keeps Sentry's own identifiers where Sentry puts them", () => {
    expect(scrubbed.event_id).toBe(HEX_KEY);
    expect(scrubbed.release).toBe('a'.repeat(40));
    expect(scrubbed.contexts?.trace).toEqual({ trace_id: HEX_KEY, span_id: 'abcdef0123456789' });
    expect(scrubbed.contexts?.app).toEqual({ k: '[address]' });
  });

  it('keeps the message and the stack frames useful', () => {
    expect(scrubbed.message).toBe('failed for [address]');
    const [value] = scrubbed.exception?.values ?? [];
    expect(value?.value).toBe('Privy said [token]');
    expect(value?.stacktrace?.frames?.[0]).toEqual({
      filename: 'https://voxsol.app/_next/static/chunks/a.js',
      function: 'handlePortfolioRequestWithTheSharedBudgetAndCache',
    });
  });
});

describe('scrubBreadcrumb', () => {
  it('keeps a fetch breadcrumb without its query', () => {
    const breadcrumb = {
      category: 'fetch',
      data: { url: `/api/portfolio?address=${ADDRESS}`, status_code: 503 },
    };
    expect(scrubBreadcrumb(breadcrumb)).toEqual({
      category: 'fetch',
      data: { url: '/api/portfolio', status_code: 503 },
    });
  });

  it.each(['console', 'ui.click', 'ui.input'])('drops %s breadcrumbs', (category) => {
    expect(scrubBreadcrumb({ category, message: 'typed text' })).toBeNull();
  });
});

describe('COLLECT_NOTHING', () => {
  it("turns off every kind of personal data Sentry's SDK collects itself", () => {
    expect(COLLECT_NOTHING).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    });
  });
});
