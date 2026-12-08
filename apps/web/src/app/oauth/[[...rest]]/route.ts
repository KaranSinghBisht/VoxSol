import { notFound } from '@/features/mcp/server/switch';

/**
 * Every /oauth path without a route of its own, /oauth itself included.
 * proxy.ts leaves /oauth out of the language redirect, so without this
 * app/[locale] would render an HTML 404 the proxy never saw, with no
 * Content-Security-Policy. It answers exactly as app/api/[[...rest]] does.
 */
function missing(): Response {
  return notFound();
}

export const GET = missing;
export const HEAD = missing;
export const POST = missing;
export const PUT = missing;
export const PATCH = missing;
export const DELETE = missing;
export const OPTIONS = missing;
