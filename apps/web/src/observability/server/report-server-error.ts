import 'server-only';
import {
  createStackParser,
  createTransport,
  dedupeIntegration,
  linkedErrorsIntegration,
  Scope,
  type BaseTransportOptions,
  type Transport,
  type TransportRequest,
} from '@sentry/core';
import { nodeStackLineParser, ServerRuntimeClient } from '@sentry/core/server';
import type { EnvSource } from '@/features/auth/public-env';
import { COLLECT_NOTHING, scrubBreadcrumb, scrubEvent } from '../scrub';
import { readSentryConfig, type SentryConfig } from '../sentry-config';
import { createServerReportBudget, type ServerReportBudget } from './server-report-budget';

/** Where on the server an error happened, as Next.js reports it, without the request itself. */
export interface ServerErrorContext {
  /** render, route, action or proxy. */
  readonly routeType: string;
  /** The route's file path, such as /[locale]/page or /api/me/route: never the URL asked for. */
  readonly routePath: string;
}

/** Long enough for Sentry to answer, short enough not to hold a function open. */
const SEND_TIMEOUT_MS = 3_000;

type Fetch = typeof fetch;

/** Sends an envelope with fetch, passing Sentry's rate-limit answers back to the SDK. */
function fetchTransport(fetchImpl: Fetch): (options: BaseTransportOptions) => Transport {
  return (options) =>
    createTransport(options, async ({ body }: TransportRequest) => {
      const response = await fetchImpl(options.url, {
        method: 'POST',
        body: typeof body === 'string' ? body : new Blob([new Uint8Array(body)]),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      return {
        statusCode: response.status,
        headers: {
          'x-sentry-rate-limits': response.headers.get('x-sentry-rate-limits'),
          'retry-after': response.headers.get('retry-after'),
        },
      };
    });
}

/** A client that sends exceptions only: no tracing, no sessions, nothing personal. */
export function createServerClient(config: SentryConfig, fetchImpl: Fetch): ServerRuntimeClient {
  const client = new ServerRuntimeClient({
    dsn: config.dsn,
    environment: config.environment,
    ...(config.release === undefined ? {} : { release: config.release }),
    transport: fetchTransport(fetchImpl),
    stackParser: createStackParser(nodeStackLineParser()),
    integrations: [dedupeIntegration(), linkedErrorsIntegration()],
    dataCollection: COLLECT_NOTHING,
    sendClientReports: false,
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
  client.init();
  return client;
}

interface CurrentClient {
  readonly dsn: string;
  readonly fetchImpl: Fetch;
  readonly client: ServerRuntimeClient;
}

/** One client per server instance, made on its first error. */
let current: CurrentClient | null = null;

function clientFor(config: SentryConfig, fetchImpl: Fetch): ServerRuntimeClient {
  if (current?.dsn !== config.dsn || current.fetchImpl !== fetchImpl) {
    current = { dsn: config.dsn, fetchImpl, client: createServerClient(config, fetchImpl) };
  }
  return current.client;
}

/** React's digest for a Server Components error: the id the browser's error page also sees. */
function digestOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('digest' in error)) return undefined;
  return typeof error.digest === 'string' ? error.digest : undefined;
}

/** What reportServerError takes besides the error: stand-ins in tests. */
export interface ServerReportDeps {
  readonly env?: EnvSource;
  readonly fetch?: Fetch;
  /** Defaults to this instance's shared budget (server-report-budget.ts). */
  readonly allow?: ServerReportBudget;
}

let sharedBudget: ServerReportBudget | null = null;

/**
 * Sends one unhandled server error to Sentry and waits until it has gone, so
 * a serverless function isn't frozen with the report still queued. Does
 * nothing, and sends nothing, without a DSN, past the instance's budget for
 * server reports, or for the same error from the same route within a minute.
 */
export async function reportServerError(
  error: unknown,
  context: ServerErrorContext,
  deps: ServerReportDeps = {},
): Promise<void> {
  const config = readSentryConfig(deps.env ?? process.env);
  if (config === null) return;
  sharedBudget ??= createServerReportBudget();
  if (!(deps.allow ?? sharedBudget)(error, context)) return;
  const client = clientFor(config, deps.fetch ?? fetch);
  const scope = new Scope();
  scope.setTags({ route_type: context.routeType, route: context.routePath });
  const digest = digestOf(error);
  if (digest !== undefined) scope.setTag('digest', digest);
  client.captureException(error, { mechanism: { type: 'onRequestError', handled: false } }, scope);
  await client.flush(SEND_TIMEOUT_MS);
}
