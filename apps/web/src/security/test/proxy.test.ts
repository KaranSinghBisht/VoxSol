import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import proxy, { config } from '@/proxy';

const ORIGIN = 'https://voxsol.app';

function run(path: string, headers?: Record<string, string>): Response {
  return proxy(new NextRequest(new URL(path, ORIGIN), { headers }));
}

/** The nonce in a response's CSP header. */
function cspNonce(response: Response): string | undefined {
  const csp = response.headers.get('content-security-policy') ?? '';
  return /'nonce-([^']+)'/.exec(csp)?.[1];
}

/** A request header the proxy forwards to Next.js, as NextResponse.next() encodes it. */
function forwarded(response: Response, name: string): string | null {
  return response.headers.get(`x-middleware-request-${name}`);
}

/** The response renders in place, with the nonce Next.js needs to tag its scripts. */
function expectRenderedWithNonce(response: Response): void {
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(cspNonce(response)).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  expect(forwarded(response, 'x-nonce')).toBe(cspNonce(response));
  expect(forwarded(response, 'content-security-policy')).toBe(
    response.headers.get('content-security-policy'),
  );
}

describe('proxy: locale routing', () => {
  it('redirects / to the default locale, with a CSP', () => {
    const response = run('/');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/en`);
    expect(cspNonce(response)).toBeDefined();
  });

  it('redirects / to Hindi for a browser that prefers it', () => {
    const response = run('/', { 'accept-language': 'hi-IN,hi;q=0.9' });
    expect(response.headers.get('location')).toBe(`${ORIGIN}/hi`);
  });

  it('redirects a page without a locale to the same page with one', () => {
    expect(run('/missing').headers.get('location')).toBe(`${ORIGIN}/en/missing`);
  });

  // /en/a.b/c has a dot, but not in its last segment, so it is a page path.
  it.each(['/en', '/hi', '/en/missing', '/en/a.b/c'])(
    'renders %s in place with the nonce',
    (path) => {
      expectRenderedWithNonce(run(path));
    },
  );
});

describe('proxy: paths with a file extension', () => {
  it.each(['/en/missing.txt', '/hi/missing.txt', '/missing.txt'])(
    'gives %s a CSP and forwards its nonce, so a 404 page keeps its scripts',
    (path) => {
      expectRenderedWithNonce(run(path));
    },
  );

  it.each([
    '/icons/icon-192.png',
    '/manifest.webmanifest',
    '/icon.svg',
    '/apple-icon.png',
    // Fixed-path files without an extension, such as a passkey related-origins file.
    '/.well-known/webauthn',
    '/.well-known/apple-app-site-association',
  ])('serves the public file %s unchanged, never redirected to a locale', (path) => {
    const response = run(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });
});

describe('proxy: nonces', () => {
  it('uses a fresh nonce for every request', () => {
    expect(cspNonce(run('/en'))).not.toBe(cspNonce(run('/en')));
  });
});

describe('proxy: violation reports', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('asks for none without a Sentry DSN', () => {
    const response = run('/en');
    expect(response.headers.get('content-security-policy')).not.toContain('report-');
    expect(response.headers.get('reporting-endpoints')).toBeNull();
  });

  it('asks for them, and names the endpoint, once a DSN is set', () => {
    vi.stubEnv(
      'SENTRY_DSN',
      'https://0123456789abcdef0123456789abcdef@o123456.ingest.us.sentry.io/4507000000000001',
    );
    const response = run('/en');
    const csp = response.headers.get('content-security-policy');
    expect(csp).toContain('report-uri /api/monitoring/csp; report-to csp');
    expect(forwarded(response, 'content-security-policy')).toBe(csp);
    expect(response.headers.get('reporting-endpoints')).toBe('csp="/api/monitoring/csp"');
  });
});

describe('proxy: the browser’s Solana RPC', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const connectSrc = (response: Response) =>
    (response.headers.get('content-security-policy') ?? '')
      .split(';')
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith('connect-src '));

  it("lets the page reach PublicNode's endpoint by default", () => {
    expect(connectSrc(run('/en'))).toBe(
      "connect-src 'self' https://auth.privy.io https://*.rpc.privy.systems https://solana-rpc.publicnode.com",
    );
  });

  it('reads the configured list per request, but never past the compiled allowlist', () => {
    vi.stubEnv('NEXT_PUBLIC_SOLANA_RPC_URLS', 'https://rpc.example.invalid/?api-key=public');
    const blocked = connectSrc(run('/en'));
    expect(blocked).toBe(
      "connect-src 'self' https://auth.privy.io https://*.rpc.privy.systems https://solana-rpc.publicnode.com",
    );
    expect(blocked).not.toContain('rpc.example.invalid');
    vi.stubEnv('NEXT_PUBLIC_SOLANA_RPC_URLS', 'https://solana-rpc.publicnode.com/?key=public');
    expect(connectSrc(run('/en'))).toBe(
      "connect-src 'self' https://auth.privy.io https://*.rpc.privy.systems https://solana-rpc.publicnode.com",
    );
  });
});

describe('proxy matcher', () => {
  // The sources as plain regular expressions. Next.js wraps each in a little
  // more (data and transport suffixes); the smoke test checks the real build.
  const sources = config.matcher.map(({ source }) => source);
  const matches = (path: string) => sources.some((source) => new RegExp(`^${source}$`).test(path));

  it.each([
    '/',
    '/en',
    '/en/missing.txt',
    '/missing.txt',
    '/icon.svg',
    '/icons/icon-192.png',
    '/apiary',
    '/_next/missing',
    '/_vercelx',
  ])('runs for %s', (path) => {
    expect(matches(path)).toBe(true);
  });

  it.each([
    '/api',
    '/api/me',
    '/api/missing',
    '/_next/static/chunks/app.js',
    '/_next/image',
    '/_vercel',
    '/_vercel/insights/view',
  ])('skips %s', (path) => {
    expect(matches(path)).toBe(false);
  });

  it('skips prefetches, which return no HTML', () => {
    for (const matcher of config.matcher) {
      expect(matcher.missing).toContainEqual({ type: 'header', key: 'next-router-prefetch' });
    }
  });
});
