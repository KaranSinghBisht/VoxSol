import { describe, expect, it } from 'vitest';
import { originCheck, siteOrigins } from '../route-origin';

const PRODUCTION = {
  VERCEL_ENV: 'production',
  VERCEL_PROJECT_PRODUCTION_URL: 'voxsol.app',
  VERCEL_URL: 'voxsol-abc123-karan.vercel.app',
  VERCEL_BRANCH_URL: 'voxsol-git-v2-karan.vercel.app',
};
const PREVIEW = { ...PRODUCTION, VERCEL_ENV: 'preview' };

function from(url: string, origin?: string): Request {
  return new Request(url, { method: 'POST', headers: origin === undefined ? {} : { origin } });
}

const origins = (origins: string[]) => ({ ok: true, origins });

describe("siteOrigins from Vercel's variables", () => {
  it('is the production domain alone in production, whatever host the request names', () => {
    expect(siteOrigins(PRODUCTION, 'https://attacker.example/api/x')).toEqual(
      origins(['https://voxsol.app']),
    );
  });

  it("is the branch's and the deployment's own domains in a preview, never production's", () => {
    expect(siteOrigins(PREVIEW, 'https://voxsol.app/api/x')).toEqual(
      origins(['https://voxsol-git-v2-karan.vercel.app', 'https://voxsol-abc123-karan.vercel.app']),
    );
  });

  it("is the request's own origin off Vercel, only on a loopback host", () => {
    expect(siteOrigins({}, 'http://localhost:3000/api/x')).toEqual(
      origins(['http://localhost:3000']),
    );
    expect(siteOrigins({}, 'http://127.0.0.1:4123/api/x')).toEqual(
      origins(['http://127.0.0.1:4123']),
    );
    expect(siteOrigins({ VERCEL_ENV: 'development' }, 'http://[::1]:3000/x')).toEqual(
      origins(['http://[::1]:3000']),
    );
    // A name that only resolves to this machine (DNS rebinding) is not a loopback host.
    expect(siteOrigins({}, 'http://rebind.attacker.example:3000/api/x')).toEqual(origins([]));
  });

  it('allows nothing when the variables are missing or malformed', () => {
    expect(siteOrigins({ VERCEL_ENV: 'production' }, 'https://voxsol.app/x')).toEqual(origins([]));
    expect(siteOrigins({ VERCEL_ENV: 'preview' }, 'https://voxsol.app/x')).toEqual(origins([]));
    const slash = {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'https://voxsol.app/',
    };
    expect(siteOrigins(slash, 'https://voxsol.app/x')).toEqual(origins([]));
    expect(siteOrigins({ VERCEL_ENV: 'staging' }, 'https://voxsol.app/x')).toEqual(origins([]));
  });
});

describe('SITE_ORIGIN', () => {
  it("pins the origin when it agrees with Vercel's", () => {
    const env = { ...PRODUCTION, SITE_ORIGIN: 'https://voxsol.app' };
    expect(siteOrigins(env, 'https://voxsol.app/x')).toEqual(origins(['https://voxsol.app']));
    const preview = { ...PREVIEW, SITE_ORIGIN: 'https://voxsol-git-v2-karan.vercel.app' };
    expect(siteOrigins(preview, 'https://x/x')).toEqual(
      origins(['https://voxsol-git-v2-karan.vercel.app']),
    );
  });

  it("refuses every write when Vercel's domain moves away from it, as a shorter domain would", () => {
    const moved = {
      ...PRODUCTION,
      VERCEL_PROJECT_PRODUCTION_URL: 'vx.app',
      SITE_ORIGIN: 'https://voxsol.app',
    };
    expect(siteOrigins(moved, 'https://voxsol.app/x')).toEqual({
      ok: false,
      problem: 'site_origin_disagrees',
    });
    expect(originCheck(from('https://voxsol.app/x', 'https://voxsol.app'), moved)).toBe(
      'site_origin_disagrees',
    );
  });

  it.each([
    'voxsol.app',
    'https://voxsol.app/',
    'https://voxsol.app/path',
    'http://voxsol.app',
    'https://a@voxsol.app',
  ])('refuses %s as malformed', (value) => {
    expect(siteOrigins({ ...PRODUCTION, SITE_ORIGIN: value }, 'https://voxsol.app/x')).toEqual({
      ok: false,
      problem: 'site_origin_malformed',
    });
  });

  it('is the origin off Vercel, where there is nothing to agree with', () => {
    const env = { SITE_ORIGIN: 'http://localhost:3000' };
    expect(siteOrigins(env, 'http://127.0.0.1:3000/x')).toEqual(origins(['http://localhost:3000']));
  });
});

describe('originCheck', () => {
  it('accepts exactly the site origin', () => {
    expect(originCheck(from('https://voxsol.app/x', 'https://voxsol.app'), PRODUCTION)).toBe(true);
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
    expect(originCheck(from('https://voxsol.app/api/x', origin), PRODUCTION)).toBe(false);
  });

  it('refuses an Origin that matches a forged Host in production', () => {
    const forged = from('https://attacker.example/api/x', 'https://attacker.example');
    expect(originCheck(forged, PRODUCTION)).toBe(false);
  });
});
