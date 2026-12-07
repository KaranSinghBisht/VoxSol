import { handleCspReport } from '@/observability/server/csp-report';
import { otherMethod } from '@/observability/server/forward';

/** CSP violation reports, passed to Sentry. The logic and its tests live in observability/server/csp-report.ts. */
export function POST(request: Request): Promise<Response> {
  return handleCspReport(request, { env: process.env });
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
