import { describe, expect, it } from 'vitest';
import { isSameSiteRequest, siteOrigins } from '../route-origin';

const PRODUCTION = {
  VERCEL_ENV: 'production',
  VERCEL_PROJECT_PRODUCTION_URL: 'voxsol.app',
  VERCEL_URL: 'voxsol-abc123-karan.vercel.app',
  VERCEL_BRANCH_URL: 'voxsol-git-v2-karan.vercel.app',
};
const PREVIEW = { ...PRODUCTION, VERCEL_ENV: 'preview' };

function from(url: string, origin?: string): Request {
  return new Request(url, {
    method: 'POST',
    headers: origin === undefined ? {} : { origin },
  });
}

describe('siteOrigins', () => {
  it('is the production domain alone in production, whatever host the request names', () => {
    expect(siteOrigins(PRODUCTION, 'https://attacker.example/api/x')).toEqual([
      'https://voxsol.app',
    ]);
  });

  it("is the branch's and the deployment's own domains in a preview, never production's", () => {
    expect(siteOrigins(PREVIEW, 'https://voxsol.app/api/x')).toEqual([
      'https://voxsol-git-v2-karan.vercel.app',
      'https://voxsol-abc123-karan.vercel.app',
    ]);
  });

  it("is the request's own origin off Vercel, only on a loopback host", () => {
    expect(siteOrigins({}, 'http://localhost:3000/api/x')).toEqual(['http://localhost:3000']);
    expect(siteOrigins({}, 'http://127.0.0.1:4123/api/x')).toEqual(['http://127.0.0.1:4123']);
    expect(siteOrigins({ VERCEL_ENV: 'development' }, 'http://[::1]:3000/x')).toEqual([
      'http://[::1]:3000',
    ]);
    // A name that only resolves to this machine (DNS rebinding) is not a loopback host.
    expect(siteOrigins({}, 'http://rebind.attacker.example:3000/api/x')).toEqual([]);
    expect(siteOrigins({}, 'https://voxsol.app/api/x')).toEqual([]);
  });

  it('allows nothing when the variables are missing or malformed', () => {
    expect(siteOrigins({ VERCEL_ENV: 'production' }, 'https://voxsol.app/x')).toEqual([]);
    expect(siteOrigins({ VERCEL_ENV: 'preview' }, 'https://voxsol.app/x')).toEqual([]);
    const malformed = {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'https://voxsol.app/',
    };
    expect(siteOrigins(malformed, 'https://voxsol.app/x')).toEqual([]);
    const withUser = { VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'a@voxsol.app' };
    expect(siteOrigins(withUser, 'https://voxsol.app/x')).toEqual([]);
    expect(siteOrigins({ VERCEL_ENV: 'staging' }, 'https://voxsol.app/x')).toEqual([]);
  });
});

describe('isSameSiteRequest', () => {
  it('accepts exactly the site origin', () => {
    expect(
      isSameSiteRequest(from('https://voxsol.app/api/x', 'https://voxsol.app'), PRODUCTION),
    ).toBe(true);
  });

  it.each([
    ['no Origin', undefined],
    ['the literal null', 'null'],
    ['another site', 'https://attacker.example'],
    ['plain http', 'http://voxsol.app'],
    ['a subdomain', 'https://www.voxsol.app'],
    ['a preview', 'https://voxsol-git-v2-karan.vercel.app'],
    ['a trailing slash', 'https://voxsol.app/'],
  ])('refuses %s in production', (_label, origin) => {
    expect(isSameSiteRequest(from('https://voxsol.app/api/x', origin), PRODUCTION)).toBe(false);
  });

  it('refuses an Origin that matches a forged Host in production', () => {
    const forged = from('https://attacker.example/api/x', 'https://attacker.example');
    expect(isSameSiteRequest(forged, PRODUCTION)).toBe(false);
  });
});
