import type { Breadcrumb, DataCollection, ErrorEvent } from '@sentry/core';
import { scrubFrameText, scrubText } from './scrub-text';

export { scrubText } from './scrub-text';

/**
 * Sentry's own switches for personal data, all off: no user fields (which
 * also tells Sentry not to infer an IP address), cookies, headers, bodies,
 * query strings, local variables or source lines. In SDK 11 this replaces
 * `sendDefaultPii`, which no longer exists. The scrubbers below are the
 * second layer, for what an error message itself quotes.
 */
export const COLLECT_NOTHING: DataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

/** Deeper than any event field Sentry keeps. */
const MAX_DEPTH = 12;

/** A stack frame's names, which get the frame rules only (scrub-text.ts). */
const FRAME_NAMES = new Set(['filename', 'abs_path', 'module', 'function']);

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What stands in for an object met a second time in one walk. */
const REPEATED = '[repeated]';

/** A stack frame: its names with the frame rules, everything else in full. */
function scrubFrame(frame: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (!isObject(frame) || seen.has(frame)) return scrubJson(frame, depth, seen);
  seen.add(frame);
  return Object.fromEntries(
    Object.entries(frame).map(([key, value]) => [
      scrubText(key),
      FRAME_NAMES.has(key) && typeof value === 'string'
        ? scrubFrameText(value)
        : scrubJson(value, depth + 1, seen),
    ]),
  );
}

/**
 * Every key and string in a JSON-like value, scrubbed, at any depth; the
 * frames of a stack trace keep their names readable. Functions and anything
 * deeper than MAX_DEPTH are dropped. Each object is walked once: one met
 * again (a cycle, or one shared by two fields) becomes "[repeated]", so a
 * value full of cycles can't make the walk grow without end.
 */
export function scrubJson(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function' ? undefined : value;
  }
  if (depth >= MAX_DEPTH) return undefined;
  if (seen.has(value)) return REPEATED;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => scrubJson(item, depth + 1, seen));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      scrubText(key),
      key === 'frames' && Array.isArray(item)
        ? item.map((frame) => scrubFrame(frame, depth + 2, seen))
        : scrubJson(item, depth + 1, seen),
    ]),
  );
}

/**
 * Top-level fields Sentry fills with its own identifiers, which look like
 * keys (an event ID is 32 hex digits, a release here is a commit hash) and
 * hold nothing about anyone: kept as they are, but only here. The SDK's
 * processing metadata never leaves; the envelope header takes the trace
 * context from it.
 */
const SENTRY_FIELDS = new Set([
  'event_id',
  'release',
  'sdk',
  'debug_meta',
  'sdkProcessingMetadata',
]);
/** Dropped whole; the request comes back with its method and URL only. */
const DROPPED_FIELDS = new Set(['user', 'server_name', 'request', 'contexts']);
/** The trace context's IDs, kept as they are. */
const TRACE_IDS = new Set(['trace_id', 'span_id', 'parent_span_id']);

function pick(source: Json, keep: (key: string) => boolean): Json {
  return Object.fromEntries(Object.entries(source).filter(([key]) => keep(key)));
}

function scrubContexts(contexts: unknown): Json {
  if (!isObject(contexts)) return {};
  const { trace, ...others } = contexts;
  const scrubbed = scrubJson(others, 1) as Json;
  if (!isObject(trace)) return scrubbed;
  const ids = pick(trace, (key) => TRACE_IDS.has(key));
  const rest = scrubJson(
    pick(trace, (key) => !TRACE_IDS.has(key)),
    2,
  ) as Json;
  return { ...scrubbed, trace: { ...rest, ...ids } };
}

/**
 * An error event as it may leave: no user and no server name; of the
 * request only its method and its URL without the query (no cookies,
 * headers, body or query string); and every other key and string scrubbed.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const scrubbed: unknown = scrubEventJson({ ...event });
  return scrubbed as ErrorEvent;
}

/** The request's method, and its URL without the query. */
function scrubRequest(request: Json): Json {
  const { url, method } = request;
  return {
    ...(typeof url === 'string' ? { url: scrubText(url) } : {}),
    ...(typeof method === 'string' ? { method } : {}),
  };
}

/** scrubEvent for an event as plain JSON, such as one the tunnel received. */
export function scrubEventJson(source: Json): Json {
  const asIs = pick(source, (key) => SENTRY_FIELDS.has(key));
  const rest = pick(source, (key) => !SENTRY_FIELDS.has(key) && !DROPPED_FIELDS.has(key));
  return {
    ...(scrubJson(rest) as Json),
    ...asIs,
    ...(source.contexts === undefined ? {} : { contexts: scrubContexts(source.contexts) }),
    ...(isObject(source.request) ? { request: scrubRequest(source.request) } : {}),
  };
}

/** Breadcrumbs that could quote what a person typed or what the console printed: never sent. */
const DROPPED_CATEGORIES = /^(?:console|ui\.)/;

/** A breadcrumb with its keys and strings scrubbed, or null to drop it. */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category !== undefined && DROPPED_CATEGORIES.test(breadcrumb.category)) {
    return null;
  }
  return scrubJson(breadcrumb) as Breadcrumb;
}
