import 'server-only';
import { z } from 'zod';
import { scrubEventJson } from '../scrub';
import { logServerError } from '../server-log';
import {
  BROWSER_PLACEHOLDER_DSN,
  envelopeEndpoint,
  readSentryConfig,
  type SentryConfig,
} from '../sentry-config';
import { parseEnvelope, serializeEventEnvelope } from './envelope';
import { answer, forwardToSentry, readBody, type MonitoringDeps } from './forward';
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
const EventPayload = z.record(z.string(), z.unknown());

/**
 * The one event to forward, scrubbed again here (the sender may not be our
 * page) and tagged with the server's own environment and release, whatever
 * the browser said. Only the first `event` item counts: attachments, user
 * feedback, check-ins, sessions, client reports, spans and anything else are
 * dropped, since the browser client sends none of them and Sentry would
 * count them against our quota.
 */
function eventToForward(body: Uint8Array, config: SentryConfig): string | null {
  const envelope = parseEnvelope(body);
  const header = BrowserHeader.safeParse(envelope?.header);
  const item = envelope?.items.find(({ type }) => type === 'event');
  if (!header.success || item === undefined) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(item.payload));
  } catch {
    // An event that isn't JSON: nothing to forward.
    return null;
  }
  const event = EventPayload.safeParse(payload);
  if (!event.success) return null;
  const tagged: Record<string, unknown> = {
    ...scrubEventJson(event.data),
    environment: config.environment,
  };
  delete tagged.release;
  if (config.release !== undefined) tagged.release = config.release;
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
 * sends under a placeholder, which is swapped for the real one here. Each
 * client and each server instance has a budget (report-budget.ts), checked
 * before the body is read.
 *
 * Without a DSN this answers 404, like any unknown /api path.
 */
export async function handleTunnelRequest(
  request: Request,
  deps: MonitoringDeps,
): Promise<Response> {
  const config = readSentryConfig(deps.env);
  if (config === null) return answer(404, 'not_found');
  const budget = (deps.budget ?? reportBudget())(request);
  if (!budget.ok) {
    return answer(429, 'too_many_requests', [['retry-after', String(budget.retryAfterSeconds)]]);
  }
  const body = await readBody(request, MAX_ENVELOPE_BYTES);
  if (body === null) return answer(413, 'too_large');
  const envelope = eventToForward(body, config);
  if (envelope === null) return answer(400, 'bad_request');
  return forwardToSentry(
    envelopeEndpoint(config),
    'application/x-sentry-envelope',
    envelope,
    { fetch: deps.fetch ?? fetch, log: deps.log ?? logServerError },
    'observability.sentry_unavailable',
  );
}
