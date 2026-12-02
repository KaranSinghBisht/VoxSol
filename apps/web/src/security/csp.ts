/** 128 random bits, base64. A fresh one for every request. */
export function createNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
}

/**
 * The Content-Security-Policy for one request. Next.js reads the nonce from
 * the request's CSP header and adds it to its own scripts and styles.
 * Development adds 'unsafe-eval' and inline styles, which React's dev tools need.
 *
 * When Privy lands, make exactly these changes, from Privy's CSP guide
 * (https://docs.privy.io/security/implementation-guide/content-security-policy):
 * - style-src: 'self' 'unsafe-inline'. Drop the nonce, because browsers
 *   ignore 'unsafe-inline' whenever a nonce is present.
 * - frame-src (replacing 'none') and a new child-src, both:
 *   https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org
 * - connect-src, after 'self':
 *   https://auth.privy.io wss://relay.walletconnect.com wss://relay.walletconnect.org
 *   wss://www.walletlink.org https://*.rpc.privy.systems https://explorer-api.walletconnect.com
 * - Only if CAPTCHA (Cloudflare Turnstile) is turned on in Privy:
 *   https://challenges.cloudflare.com in script-src and frame-src.
 * - Only if a Privy base domain is enabled: that instance, e.g. https://privy.voxsol.app.
 * The guide says these lists change between SDK versions: re-check it on every Privy upgrade.
 *
 * Later: the Helius secure RPC URL the browser simulates through goes in
 * connect-src. Jupiter's API stays server-side and needs nothing here.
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
    'style-src': ["'self'", isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`],
    'img-src': ["'self'", 'blob:', 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'"],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'frame-src': ["'none'"],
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
