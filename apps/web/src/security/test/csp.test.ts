import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy } from '../csp';

const NONCE = 'q2dVb3hTb2xOb25jZQ==';

/** Splits a policy into its directives: name to sources. */
function parse(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(';').map((directive) => {
      const [name = '', ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe('buildContentSecurityPolicy in production', () => {
  const policy = parse(buildContentSecurityPolicy(NONCE, false));

  it('allows scripts by nonce, without eval', () => {
    const scripts = policy.get('script-src');
    expect(scripts).toContain(`'nonce-${NONCE}'`);
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("'unsafe-eval'");
  });

  it("allows inline styles, with no nonce to cancel 'unsafe-inline'", () => {
    expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("frames only Privy's auth origin", () => {
    expect(policy.get('frame-src')).toEqual(['https://auth.privy.io']);
    expect(policy.get('child-src')).toEqual(['https://auth.privy.io']);
  });

  it('connects only to itself and Privy', () => {
    expect(policy.get('connect-src')).toEqual([
      "'self'",
      'https://auth.privy.io',
      'https://*.rpc.privy.systems',
    ]);
  });

  it('cannot be framed and loads no plugins', () => {
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
  });

  it('upgrades insecure requests', () => {
    expect(policy.has('upgrade-insecure-requests')).toBe(true);
  });
});

describe('buildContentSecurityPolicy in development', () => {
  const policy = parse(buildContentSecurityPolicy(NONCE, true));

  it("adds 'unsafe-eval' for React's dev tools and keeps the nonce", () => {
    expect(policy.get('script-src')).toContain("'unsafe-eval'");
    expect(policy.get('script-src')).toContain(`'nonce-${NONCE}'`);
  });

  it('keeps the same Privy sources', () => {
    expect(policy.get('frame-src')).toEqual(['https://auth.privy.io']);
    expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  });
});
