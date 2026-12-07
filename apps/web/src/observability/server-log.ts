import 'server-only';

/** A value safe to put in a log line: never a token, a secret or anything that identifies a person. */
export type LogValue = string | number | boolean | null;

export type ServerLog = (event: string, fields?: Readonly<Record<string, LogValue>>) => void;

/**
 * Writes one JSON line to stderr, which Vercel keeps with the function's logs.
 * Our own events (a provider outage, a missing key) go through here, never
 * through console directly. Sentry gets the exceptions nothing handled
 * (instrumentation.ts), not these. The fixed keys come last, so a field
 * can't overwrite them.
 */
export const logServerError: ServerLog = (event, fields = {}) => {
  const line = { ...fields, level: 'error', event, time: new Date().toISOString() };
  // eslint-disable-next-line no-console -- the one sanctioned sink for our own server events
  console.error(JSON.stringify(line));
};
