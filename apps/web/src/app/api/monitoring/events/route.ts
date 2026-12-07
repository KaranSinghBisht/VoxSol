import { otherMethod } from '@/observability/server/forward';
import { handleTunnelRequest } from '@/observability/server/sentry-tunnel';

/** The browser's error reports, passed to Sentry. The logic and its tests live in observability/server/sentry-tunnel.ts. */
export function POST(request: Request): Promise<Response> {
  return handleTunnelRequest(request, { env: process.env });
}

/** Every other method answers in JSON, like the rest of /api. */
function other(): Response {
  return otherMethod(process.env);
}

export const GET = other;
export const HEAD = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
