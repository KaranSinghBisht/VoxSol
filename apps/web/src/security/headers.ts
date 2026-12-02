/**
 * Sent on every response (see next.config.ts). The Content-Security-Policy
 * is not here: it carries a per-request nonce, so proxy.ts sets it.
 */
export const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Legacy twin of the CSP's frame-ancestors 'none', for older browsers.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Microphone for voice, camera for scanning address QR codes; both only for our own origin.
  {
    key: 'Permissions-Policy',
    value: 'camera=(self), microphone=(self), geolocation=(), browsing-topics=()',
  },
];
