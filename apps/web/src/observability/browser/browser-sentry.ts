import {
  breadcrumbsIntegration,
  BrowserClient,
  dedupeIntegration,
  defaultStackParser,
  globalHandlersIntegration,
  linkedErrorsIntegration,
  makeFetchTransport,
  setCurrentClient,
} from '@sentry/browser';
import { COLLECT_NOTHING, scrubBreadcrumb, scrubEvent } from '../scrub';
import { BROWSER_PLACEHOLDER_DSN, SENTRY_TUNNEL_PATH } from '../sentry-config';

/** The SDK exports this type under no name of its own. */
type BrowserClientOptions = ConstructorParameters<typeof BrowserClient>[0];

/**
 * The browser client's options: errors only. No tracing, session replay,
 * profiling, feedback widget or sessions; Sentry's client reports are off
 * too. Uncaught errors and rejections are caught; the only breadcrumbs are
 * page changes and fetches, by URL without the query (no clicks, keys or
 * console). Reports go to our own origin, without cookies, under a
 * placeholder DSN: the tunnel puts the real one, the environment and the
 * release in when it forwards them (server/sentry-tunnel.ts).
 */
export function browserClientOptions(): BrowserClientOptions {
  return {
    dsn: BROWSER_PLACEHOLDER_DSN,
    tunnel: SENTRY_TUNNEL_PATH,
    transport: makeFetchTransport,
    transportOptions: { fetchOptions: { credentials: 'omit' } },
    stackParser: defaultStackParser,
    integrations: [
      globalHandlersIntegration(),
      linkedErrorsIntegration(),
      dedupeIntegration(),
      breadcrumbsIntegration({ dom: false, fetch: true, history: true, sentry: false, xhr: false }),
    ],
    dataCollection: COLLECT_NOTHING,
    sendClientReports: false,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}

/**
 * Starts the one Sentry client of this page and returns how to report an
 * error that a React error boundary caught (those never reach the global
 * handlers). Only browser-reporter.ts imports this, with a dynamic import,
 * so the SDK is in a chunk of its own that loads only when reporting is on.
 */
export function startBrowserSentry(): (error: unknown) => void {
  const client = new BrowserClient(browserClientOptions());
  setCurrentClient(client);
  client.init();
  return (error) => {
    client.captureException(error, { mechanism: { type: 'react.error-boundary', handled: true } });
  };
}
