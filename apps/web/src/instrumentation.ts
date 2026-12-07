import type { Instrumentation } from 'next';
import { readSentryConfig } from './observability/sentry-config';

/**
 * Every server error Next.js catches (Server Components, route handlers,
 * server actions and proxy.ts) goes to Sentry once SENTRY_DSN is
 * set. Without it this returns at once: Sentry's code never loads and nothing
 * is sent. Only the error and where it happened are passed on; the request's
 * path, query and headers stay here. Errors our own code expects, such as a
 * provider outage, are handled and logged (observability/server-log.ts) and
 * never reach this.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  // Every route here runs on Node.js; the Edge runtime would need its own reporter.
  if (process.env.NEXT_RUNTIME !== 'nodejs' || readSentryConfig(process.env) === null) return;
  const { reportServerError } = await import('./observability/server/report-server-error');
  await reportServerError(error, { routeType: context.routeType, routePath: context.routePath });
};
