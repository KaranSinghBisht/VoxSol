import { describe, expect, it } from 'vitest';
import { createRequestBudget } from '@/security/request-budget';
import { config } from '@/proxy';
import { createClientBudget } from '../client-budget';

function from(address?: string): Request {
  const headers = address === undefined ? undefined : { 'x-vercel-forwarded-for': address };
  return new Request('https://voxsol.app/oauth/token', { method: 'POST', headers });
}

describe('the per-network budget on /oauth/*', () => {
  it('charges each network on its own, an IPv6 /64 as one, and Vercel’s header only', () => {
    const now = () => Date.parse('2026-12-08T12:00:00Z');
    const budget = createClientBudget(createRequestBudget({ burst: 2, perMinute: 1, now }));
    expect([budget(from('203.0.113.9')), budget(from('203.0.113.9'))]).toEqual([
      { ok: true },
      { ok: true },
    ]);
    expect(budget(from('203.0.113.9'))).toMatchObject({ ok: false });
    expect(budget(from('198.51.100.7'))).toEqual({ ok: true });
    expect(budget(from('2001:db8:1:2::1'))).toEqual({ ok: true });
    expect(budget(from('2001:db8:1:2:ffff::9'))).toEqual({ ok: true });
    expect(budget(from('2001:db8:1:2:aaaa::3'))).toMatchObject({ ok: false });
    // A client's own X-Forwarded-For is not the key: Vercel overwrites it, and it isn't read.
    const spoofed = new Request('https://voxsol.app/oauth/token', {
      headers: { 'x-forwarded-for': '192.0.2.1', 'x-vercel-forwarded-for': '203.0.113.9' },
    });
    expect(budget(spoofed)).toMatchObject({ ok: false });
  });
});

describe('the language redirect', () => {
  const sources = config.matcher.map(({ source }) => source);
  const runs = (path: string) => sources.some((source) => new RegExp(`^${source}$`).test(path));

  it.each(['/mcp', '/mcp/anything', '/oauth', '/oauth/authorize', '/oauth/token'])(
    'leaves %s alone',
    (path) => {
      expect(runs(path)).toBe(false);
    },
  );

  it.each(['/mcpx', '/oauthx', '/connect', '/.well-known/oauth-authorization-server'])(
    'still runs for %s',
    (path) => {
      expect(runs(path)).toBe(true);
    },
  );
});
