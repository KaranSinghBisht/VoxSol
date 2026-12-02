import createMiddleware from 'next-intl/middleware';
import type { NextRequest } from 'next/server';
import { routing } from './i18n/routing';
import { buildContentSecurityPolicy, createNonce } from './security/csp';

const handleI18nRouting = createMiddleware(routing);

export default function proxy(request: NextRequest) {
  const nonce = createNonce();
  const csp = buildContentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');

  // next-intl copies these request headers into the request it forwards,
  // which is where Next.js looks for the nonce while rendering.
  request.headers.set('x-nonce', nonce);
  request.headers.set('content-security-policy', csp);

  const response = handleI18nRouting(request);
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not API routes, Next.js internals, or files with an extension.
      source: '/((?!api|_next|_vercel|.*\\..*).*)',
      // Prefetches return no HTML, so they need no nonce.
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
