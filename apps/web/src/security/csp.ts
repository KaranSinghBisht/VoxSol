// scripts/smoke.ts imports this file and runs under plain Node, which knows
// nothing of the "@/" alias: keep this file free of imports, or use relative ones.
import { ALLOWED_RPC_ORIGINS } from '../features/chain/endpoints.ts';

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

/** Where browsers send violation reports: app/api/monitoring/csp. */
export const CSP_REPORT_PATH = '/api/monitoring/csp';
/** The report-to group, which the Reporting-Endpoints header maps to CSP_REPORT_PATH. */
const CSP_REPORT_GROUP = 'csp';
/**
 * The Reporting-Endpoints header that goes with a reporting policy. A
 * relative URL resolves against the page, as the Reporting API specifies.
 */
export const REPORTING_ENDPOINTS = `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`;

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
 * With `reportViolations` (only once a Sentry DSN is set), violations are
 * reported to our own origin, which passes them to Sentry, so a Privy change
 * that needs a new origin raises an alert instead of quietly breaking
 * sign-in. Both forms: report-uri for browsers without the Reporting API, and
 * report-to, which names the endpoint proxy.ts sends in Reporting-Endpoints.
 * Same-origin, so connect-src needs no Sentry host and Sentry never sees a
 * visitor's address.
 *
 * `rpcOrigins` are the origins of the browser's own Solana RPC endpoints
 * (features/chain/endpoints.ts, rpcOriginsOf): the transaction check reads
 * accounts and simulates there before any signature, never through VoxSol's
 * server. Those origins join connect-src, after Privy's, but only the ones
 * in the compiled ALLOWED_RPC_ORIGINS: whatever a caller passes, nothing
 * else can reach the policy, so no value can add a host or a directive. By
 * default that is PublicNode's alone. The page and this policy read the
 * same list for the same request.
 *
 * Still to add when it lands: a Privy base domain, if one is enabled (that
 * instance, e.g. https://privy.voxsol.app). Jupiter's API stays server-side
 * and needs nothing here.
 */
export function buildContentSecurityPolicy(
  nonce: string,
  isDev: boolean,
  reportViolations: boolean,
  rpcOrigins: readonly string[],
): string {
  const allowedRpc = ALLOWED_RPC_ORIGINS.filter((origin) => rpcOrigins.includes(origin));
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
    'connect-src': ["'self'", PRIVY_AUTH, PRIVY_RPC, ...allowedRpc],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'frame-src': [PRIVY_AUTH, TURNSTILE],
    'child-src': [PRIVY_AUTH],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    ...(isDev ? {} : { 'upgrade-insecure-requests': [] }),
    ...(reportViolations
      ? { 'report-uri': [CSP_REPORT_PATH], 'report-to': [CSP_REPORT_GROUP] }
      : {}),
  };
  return Object.entries(directives)
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ');
}
