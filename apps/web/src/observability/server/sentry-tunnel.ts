import 'server-only';
import * as z from 'zod';
import { scrubEventJson } from '../scrub';
import { logServerError } from '../server-log';
import {
  BROWSER_PLACEHOLDER_DSN,
  envelopeEndpoint,
  readSentryConfig,
  type SentryConfig,
} from '../sentry-config';
import { parseEnvelope, serializeEventEnvelope } from './envelope';
import { answer, forwardToSentry, tooMany, type MonitoringDeps } from './forward';
import { readBody, readDeadline, unreadable } from './read-body';
import { reportBudget } from './report-budget';

/**
 * Far above a scrubbed error event, which is a few kilobytes; there are no
 * attachments or replays to make one larger.
 */
const MAX_ENVELOPE_BYTES = 200_000;

/** The browser's envelope header: it must name the placeholder, never a real DSN. */
const BrowserHeader = z.looseObject({
  dsn: z.literal(BROWSER_PLACEHOLDER_DSN),
  event_id: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .optional(),
});
/** An error event, which has no `type`: transactions, feedback and the rest name theirs. */
const ErrorEventPayload = z.record(z.string(), z.unknown()).refine((event) => !('type' in event));

/**
 * Fields never forwarded from a browser: the SDK's internal metadata, and
 * debug images, which name every script file the page loaded.
 */
const NOT_FORWARDED = new Set(['sdkProcessingMetadata', 'debug_meta', 'release']);

/** The envelope's event payload, parsed, or null when it isn't JSON. */
function readEvent(body: Uint8Array): { header: unknown; event: unknown } | null {
  const envelope = parseEnvelope(body);
  const item = envelope?.items.find(({ type }) => type === 'event');
  if (envelope === null || item === undefined) return null;
  try {
    return { header: envelope.header, event: JSON.parse(new TextDecoder().decode(item.payload)) };
  } catch {
    // An event that isn't JSON: nothing to forward.
    return null;
  }
}

/**
 * The one error event to forward, scrubbed again here (the sender may not be
 * our page) and tagged with the server's own environment and release,
 * whatever the browser said. Only the first `event` item counts, and only
 * if it is an error: attachments, user feedback, check-ins, sessions,
 * client reports, transactions, spans and anything else are dropped, since
 * the browser client sends none of them and Sentry would count them
 * against our quota.
 */
function eventToForward(body: Uint8Array, config: SentryConfig): string | null {
  const read = readEvent(body);
  const header = BrowserHeader.safeParse(read?.header);
  const event = ErrorEventPayload.safeParse(read?.event);
  if (!header.success || !event.success) return null;
  const kept = Object.entries(scrubEventJson(event.data)).filter(
    ([key]) => !NOT_FORWARDED.has(key),
  );
  const tagged = {
    ...Object.fromEntries(kept),
    environment: config.environment,
    ...(config.release === undefined ? {} : { release: config.release }),
  };
  const { event_id: eventId } = header.data;
  return serializeEventEnvelope(
    { ...(eventId === undefined ? {} : { event_id: eventId }), dsn: config.dsn },
    tagged,
  );
}

/**
 * POST /api/monitoring/events: the browser's error reports, passed to Sentry
 * from our own origin. Sentry's host stays out of the CSP, blockers that
 * drop requests to Sentry don't drop these, and Sentry sees our server's
 * address, never the visitor's. The browser never has the real DSN: it
 * sends under a placeholder, which is swapped for the real one here. The
 * sender's budget is charged before the body is read, and the instance's
 * only once an event is accepted (report-budget.ts).
 *
 * Without a DSN this answers 404, like any unknown /api path.
 */
export async function handleTunnelRequest(
  request: Request,
  deps: MonitoringDeps,
): Promise<Response> {
  const config = readSentryConfig(deps.env);
  if (config === null) return answer(404, 'not_found');
  const budget = deps.budget ?? reportBudget();
  const client = budget.client(request);
  if (!client.ok) return tooMany(client.retryAfterSeconds);
  const body = await readBody(request, MAX_ENVELOPE_BYTES, (deps.deadline ?? readDeadline)());
  if (!(body instanceof Uint8Array)) return unreadable(body);
  const envelope = eventToForward(body, config);
  if (envelope === null) return answer(400, 'bad_request');
  const instance = budget.forward();
  if (!instance.ok) return tooMany(instance.retryAfterSeconds);
  return forwardToSentry(
    envelopeEndpoint(config),
    'application/x-sentry-envelope',
    envelope,
    { fetch: deps.fetch ?? fetch, log: deps.log ?? logServerError },
    'observability.sentry_unavailable',
  );
}
