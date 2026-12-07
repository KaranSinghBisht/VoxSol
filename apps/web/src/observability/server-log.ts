import 'server-only';
import { keepInDatabase } from '@/server/app-log-sink';

/** A value safe to put in a log line: never a token, a secret or anything that identifies a person. */
export type LogValue = string | number | boolean | null;

export type LogLevel = 'info' | 'warn' | 'error';

export type ServerLog = (event: string, fields?: Readonly<Record<string, LogValue>>) => void;

/**
 * The console transport alone: one JSON line, on stdout for info and on
 * stderr for warnings and errors, which Vercel keeps with the function's
 * logs (for an hour on the free plan). The fixed keys come last, so a field
 * can't overwrite them. Use the loggers below; this is exported only as
 * the place a failed database write is reported, which must not go back
 * through them.
 */
export function writeConsoleLine(
  level: LogLevel,
  event: string,
  fields: Readonly<Record<string, LogValue>>,
): void {
  const line = JSON.stringify({ ...fields, level, event, time: new Date().toISOString() });
  /* eslint-disable no-console -- the one sanctioned sink for our own server events */
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
  /* eslint-enable no-console */
}

/**
 * Our own events (a provider outage, a missing key, a job's run) go through
 * these, never through console directly. Each line goes to the console and,
 * once a database is configured, to its app_logs table for 180 days, written
 * after the response is sent (server/app-log-sink.ts). Sentry gets the
 * exceptions nothing handled (instrumentation.ts), not these.
 */
function logAt(level: LogLevel): ServerLog {
  return (event, fields = {}) => {
    writeConsoleLine(level, event, fields);
    keepInDatabase({ level, event, fields }, writeConsoleLine);
  };
}

export const logServerError: ServerLog = logAt('error');
export const logServerWarning: ServerLog = logAt('warn');
export const logServerInfo: ServerLog = logAt('info');
