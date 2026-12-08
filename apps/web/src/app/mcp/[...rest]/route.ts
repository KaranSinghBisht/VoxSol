import { notFound } from '@/features/mcp/server/switch';

/**
 * Every path under /mcp: none exists. proxy.ts leaves /mcp out of the
 * language redirect, so without this app/[locale] would render an HTML 404
 * without a Content-Security-Policy. It answers as app/api/[[...rest]] does.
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
