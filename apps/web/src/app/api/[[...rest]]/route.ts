/**
 * Every /api path without a route of its own, /api itself included. Without
 * this, app/[locale] would catch it and render an HTML 404 that the proxy
 * never saw, so the page would carry no Content-Security-Policy. API paths
 * answer in JSON only, and the more specific routes beside this one win.
 */
function notFound(): Response {
  return Response.json(
    { error: 'not_found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}

export const GET = notFound;
export const HEAD = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
