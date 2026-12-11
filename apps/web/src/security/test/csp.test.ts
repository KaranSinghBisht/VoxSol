import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOLANA_RPC_URLS,
  readSolanaRpcUrls,
  rpcOriginsOf,
} from '@/features/chain/endpoints';
import { buildContentSecurityPolicy, CSP_REPORT_PATH, REPORTING_ENDPOINTS } from '../csp';

const NONCE = 'q2dVb3hTb2xOb25jZQ==';
/** The default endpoint list's origins: PublicNode's alone. */
const DEFAULT_ORIGINS = rpcOriginsOf(DEFAULT_SOLANA_RPC_URLS);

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
  const policy = parse(buildContentSecurityPolicy(NONCE, false, false, DEFAULT_ORIGINS));

  it('allows scripts by nonce, without eval', () => {
    const scripts = policy.get('script-src');
    expect(scripts).toContain(`'nonce-${NONCE}'`);
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("'unsafe-eval'");
  });

  // Under 'strict-dynamic' a host would be ignored, so one here would only mislead.
  it('names no host in script-src, not even Turnstile', () => {
    expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${NONCE}'`, "'strict-dynamic'"]);
  });

  it("allows inline styles, with no nonce to cancel 'unsafe-inline'", () => {
    expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("frames only Privy's auth origin and Turnstile's challenge", () => {
    expect(policy.get('frame-src')).toEqual([
      'https://auth.privy.io',
      'https://challenges.cloudflare.com',
    ]);
  });

  // frame-src governs frames wherever it exists, so child-src keeps Privy's guide only.
  it("lists only Privy's auth origin in child-src", () => {
    expect(policy.get('child-src')).toEqual(['https://auth.privy.io']);
  });

  it("connects only to itself, Privy and, by default, PublicNode's Solana RPC", () => {
    expect(policy.get('connect-src')).toEqual([
      "'self'",
      'https://auth.privy.io',
      'https://*.rpc.privy.systems',
      'https://solana-rpc.publicnode.com',
    ]);
  });

  it('cannot be framed and loads no plugins', () => {
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
  });

  it('upgrades insecure requests', () => {
    expect(policy.has('upgrade-insecure-requests')).toBe(true);
  });

  it('asks for no violation reports unless told to', () => {
    expect(policy.has('report-uri')).toBe(false);
    expect(policy.has('report-to')).toBe(false);
  });
});

describe('buildContentSecurityPolicy and the browser’s Solana RPC', () => {
  const connectSrc = (origins: readonly string[]) =>
    parse(buildContentSecurityPolicy(NONCE, false, false, origins)).get('connect-src');
  const PRIVY_ONLY = ["'self'", 'https://auth.privy.io', 'https://*.rpc.privy.systems'];

  it('adds an allowed configured origin to connect-src', () => {
    const urls = readSolanaRpcUrls({
      NEXT_PUBLIC_SOLANA_RPC_URLS: 'https://solana-rpc.publicnode.com/key/abc',
    });
    expect(connectSrc(rpcOriginsOf(urls))).toEqual([
      ...PRIVY_ONLY,
      'https://solana-rpc.publicnode.com',
    ]);
  });

  it('adds no origin outside the compiled allowlist, however it gets here', () => {
    const urls = readSolanaRpcUrls({
      NEXT_PUBLIC_SOLANA_RPC_URLS: 'https://attacker.example.invalid/',
    });
    expect(connectSrc(rpcOriginsOf(urls))).toEqual([
      ...PRIVY_ONLY,
      'https://solana-rpc.publicnode.com',
    ]);
    expect(connectSrc(['https://attacker.example.invalid'])).toEqual(PRIVY_ONLY);
  });

  it('cannot be made to carry a host or a directive by a hostile value', () => {
    const hostile = [
      "https://x.invalid; script-src 'unsafe-inline' *",
      'https://solana-rpc.publicnode.com; report-uri https://x.invalid',
      '*',
    ];
    const policy = buildContentSecurityPolicy(NONCE, false, false, hostile);
    expect(parse(policy).get('connect-src')).toEqual(PRIVY_ONLY);
    expect(policy).not.toContain('x.invalid');
    expect(policy).not.toContain("'unsafe-inline' *");
    expect(policy).toBe(buildContentSecurityPolicy(NONCE, false, false, []));
  });

  it('uses the compiled default when the configured list is malformed', () => {
    const urls = readSolanaRpcUrls({ NEXT_PUBLIC_SOLANA_RPC_URLS: 'http://plain.invalid' });
    expect(connectSrc(rpcOriginsOf(urls))).toEqual([
      ...PRIVY_ONLY,
      'https://solana-rpc.publicnode.com',
    ]);
    expect(urls.join(' ')).not.toContain('plain.invalid');
  });

  it('changes only connect-src: every other directive is the same with or without RPC origins', () => {
    const without = parse(buildContentSecurityPolicy(NONCE, false, false, []));
    const withDefault = parse(buildContentSecurityPolicy(NONCE, false, false, DEFAULT_ORIGINS));
    for (const [name, sources] of without) {
      if (name !== 'connect-src') expect(withDefault.get(name)).toEqual(sources);
    }
    expect([...withDefault.keys()]).toEqual([...without.keys()]);
  });
});

describe('buildContentSecurityPolicy with violation reports (a Sentry DSN is set)', () => {
  const plain = buildContentSecurityPolicy(NONCE, false, false, DEFAULT_ORIGINS);
  const reporting = buildContentSecurityPolicy(NONCE, false, true, DEFAULT_ORIGINS);

  it('reports to our own origin, in both formats', () => {
    const policy = parse(reporting);
    expect(policy.get('report-uri')).toEqual([CSP_REPORT_PATH]);
    expect(policy.get('report-to')).toEqual(['csp']);
    expect(REPORTING_ENDPOINTS).toBe(`csp="${CSP_REPORT_PATH}"`);
  });

  it('changes nothing else: no Sentry host in connect-src', () => {
    expect(reporting.startsWith(`${plain}; `)).toBe(true);
    expect(parse(reporting).get('connect-src')).toEqual(parse(plain).get('connect-src'));
  });
});

describe('buildContentSecurityPolicy in development', () => {
  const policy = parse(buildContentSecurityPolicy(NONCE, true, false, DEFAULT_ORIGINS));

  it("adds 'unsafe-eval' for React's dev tools and keeps the nonce", () => {
    expect(policy.get('script-src')).toContain("'unsafe-eval'");
    expect(policy.get('script-src')).toContain(`'nonce-${NONCE}'`);
  });

  it('keeps the same Privy, Turnstile and RPC sources', () => {
    expect(policy.get('frame-src')).toEqual([
      'https://auth.privy.io',
      'https://challenges.cloudflare.com',
    ]);
    expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(policy.get('connect-src')).toContain('https://solana-rpc.publicnode.com');
  });
});
