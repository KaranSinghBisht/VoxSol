import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';
import { readSolanaRpcUrls, rpcOriginsOf } from './features/chain/endpoints';
import { readSentryConfig } from './observability/sentry-config';
import { buildContentSecurityPolicy, createNonce, REPORTING_ENDPOINTS } from './security/csp';

const handleI18nRouting = createMiddleware(routing);

/** A last path segment with a dot and more after it, like /icon.svg or /en/missing.txt. */
const FILE_EXTENSION = /\.[^/]+$/;
/**
 * Files that browsers and apps fetch at fixed paths, often without an
 * extension (a passkey related-origins file at /.well-known/webauthn,
 * apple-app-site-association): never redirected to a locale.
 */
const WELL_KNOWN = /^\/\.well-known\//;

function isFilePath(pathname: string): boolean {
  return FILE_EXTENSION.test(pathname) || WELL_KNOWN.test(pathname);
}

/**
 * Gives every response the matcher sends here a fresh Content-Security-Policy.
 * Next.js reads the nonce from the request's CSP header while rendering and
 * adds it to its own scripts, so both branches forward these request headers:
 * - A file path (one with an extension, or under /.well-known/) skips locale
 *   routing: a public file is served unchanged, never redirected to a locale,
 *   and the HTML 404 that app/[locale] renders for a missing one still gets
 *   nonce'd scripts.
 * - Any other path goes through next-intl, which copies the request headers
 *   into the request it forwards.
 */
export default function proxy(request: NextRequest): NextResponse {
  const nonce = createNonce();
  // Violation reports go to Sentry, so the policy asks for them only once a DSN is set.
  const reportViolations = readSentryConfig(process.env) !== null;
  // The same endpoint list the page passes to the browser, read for this request.
  const rpcOrigins = rpcOriginsOf(readSolanaRpcUrls(process.env));
  const csp = buildContentSecurityPolicy(
    nonce,
    process.env.NODE_ENV === 'development',
    reportViolations,
    rpcOrigins,
  );
  request.headers.set('x-nonce', nonce);
  request.headers.set('content-security-policy', csp);

  const response = isFilePath(request.nextUrl.pathname)
    ? NextResponse.next({ request: { headers: request.headers } })
    : handleI18nRouting(request);
  response.headers.set('content-security-policy', csp);
  if (reportViolations) response.headers.set('reporting-endpoints', REPORTING_ENDPOINTS);
  return response;
}

export const config = {
  matcher: [
    {
      // Every path except API routes, the Claude connection's /mcp and
      // /oauth (machine endpoints answering JSON and redirects, never a
      // language redirect), Next.js's build assets and image optimizer, and
      // Vercel's own paths. Each must be a whole segment, so /apiary and
      // /mcpx still come here. app/api/[[...rest]], app/oauth/[[...rest]]
      // and app/mcp/[...rest] answer unknown paths under them in JSON, so
      // app/[locale] never renders HTML for them. /.well-known/ comes here
      // and skips locale routing like any file path.
      source: '/((?!(?:api|mcp|oauth|_next/static|_next/image|_vercel)(?:/|$)).*)',
      // Prefetches return no HTML, so they need no nonce.
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
