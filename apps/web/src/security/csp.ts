// scripts/smoke.ts imports this file and runs under plain Node, which knows
// nothing of the "@/" alias: keep this file free of imports, or use relative ones.

/** 128 random bits, base64. A fresh one for every request. */
export function createNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
}

/** Privy's auth origin: its API, and the iframe that holds the embedded wallet. */
const PRIVY_AUTH = 'https://auth.privy.io';
/** Privy's RPC proxy. */
const PRIVY_RPC = 'https://*.rpc.privy.systems';
/** Cloudflare Turnstile, Privy's CAPTCHA: its loader script and its challenge iframe. */
const TURNSTILE = 'https://challenges.cloudflare.com';

/**
 * The Content-Security-Policy for one request. Next.js reads the nonce from
 * the request's CSP header and adds it to its own scripts. Development adds
 * 'unsafe-eval', which React's dev tools need.
 *
 * Privy's sources follow its CSP guide
 * (https://docs.privy.io/security/implementation-guide/content-security-policy),
 * minus the WalletConnect entries, because outside wallets are off:
 * - style-src 'self' 'unsafe-inline' with no nonce: Privy injects styles, and
 *   browsers ignore 'unsafe-inline' whenever a nonce is present.
 * - frame-src (no longer 'none') and child-src: Privy's auth iframe.
 * - connect-src: Privy's API and its RPC proxy.
 * The guide says these lists change between SDK versions: re-check it on every Privy upgrade.
 *
 * Privy's CAPTCHA (Cloudflare Turnstile, switched on in Privy's dashboard)
 * needs one entry: Turnstile's challenge iframe, in frame-src. Its loader
 * script needs none. Privy inserts it from its own chunk with createElement,
 * which 'strict-dynamic' already trusts, and carries the page's nonce
 * (PrivyProvider's config.scriptNonce, see security/page-nonce.ts) for
 * browsers that know nonces but not 'strict-dynamic'. A host in script-src
 * would do nothing: with 'strict-dynamic', CSP3 browsers ignore host sources
 * there. SECURITY.md has the evidence.
 *
 * Still to add, each when it lands:
 * - A Privy base domain, if one is enabled: that instance, e.g. https://privy.voxsol.app.
 * - The Helius secure RPC URL the browser simulates through, in connect-src.
 * - Violation reports (report-to) into Sentry, so a Privy change that needs a
 *   new origin raises an alert instead of quietly breaking sign-in.
 * Jupiter's API stays server-side and needs nothing here.
 */
export function buildContentSecurityPolicy(nonce: string, isDev: boolean): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(isDev ? ["'unsafe-eval'"] : []),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'blob:', 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", PRIVY_AUTH, PRIVY_RPC],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'frame-src': [PRIVY_AUTH, TURNSTILE],
    'child-src': [PRIVY_AUTH],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    ...(isDev ? {} : { 'upgrade-insecure-requests': [] }),
  };
  return Object.entries(directives)
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ');
}
