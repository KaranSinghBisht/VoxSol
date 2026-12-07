import type { EnvSource } from '@/features/auth/public-env';

/**
 * Error reporting's settings, on the server only. Without a DSN there are
 * none, and nothing reports: no client starts, no request leaves, and the
 * policy has no report directives.
 */
export interface SentryConfig {
  /** As set: https://<public key>@<host>/<project id>. Never sent to the browser. */
  readonly dsn: string;
  readonly publicKey: string;
  readonly host: string;
  readonly projectId: string;
  /** Vercel's environment name (production, preview), or "local". */
  readonly environment: string;
  /** The deployed commit, when Vercel says which. */
  readonly release?: string;
}

/** Where the browser sends its reports: our own origin (app/api/monitoring/events), never Sentry's. */
export const SENTRY_TUNNEL_PATH = '/api/monitoring/events';

/**
 * The DSN the browser's SDK is given. It points nowhere (.invalid is a
 * reserved name that never resolves) and carries no key: the browser only
 * needs a DSN in the right shape to build envelopes, and the tunnel accepts
 * only envelopes that carry this one and swaps in the real DSN. So the real
 * one never reaches a page, and nobody can send to our Sentry project
 * without going through the tunnel's limits.
 */
export const BROWSER_PLACEHOLDER_DSN =
  'https://00000000000000000000000000000000@sentry.voxsol.invalid/0';

/**
 * A DSN for Sentry's own cloud: a 32-hex public key, an ingest host such as
 * o4507.ingest.us.sentry.io (with or without a region), and a numeric
 * project. Nothing else, so the reports we forward can only go to Sentry.
 */
const DSN =
  /^https:\/\/([0-9a-f]{32})@(o\d{1,20}\.ingest(?:\.[a-z]{2,3})?\.sentry\.io)\/(\d{1,20})$/;
const ENVIRONMENT = /^[a-z]{1,32}$/;
const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The settings from the environment, or null when SENTRY_DSN is unset,
 * blank or not a Sentry cloud DSN. Pass `process.env` at request time, like
 * the Privy IDs, so CI builds without it.
 */
export function readSentryConfig(env: EnvSource): SentryConfig | null {
  const dsn = env.SENTRY_DSN?.trim();
  const match = dsn === undefined ? null : DSN.exec(dsn);
  if (dsn === undefined || match === null) return null;
  const [, publicKey = '', host = '', projectId = ''] = match;
  const vercelEnv = env.VERCEL_ENV;
  const commit = env.VERCEL_GIT_COMMIT_SHA;
  return {
    dsn,
    publicKey,
    host,
    projectId,
    environment: vercelEnv !== undefined && ENVIRONMENT.test(vercelEnv) ? vercelEnv : 'local',
    ...(commit !== undefined && COMMIT.test(commit) ? { release: commit } : {}),
  };
}

/** Sentry's endpoint for error envelopes. */
export function envelopeEndpoint(config: SentryConfig): string {
  return `https://${config.host}/api/${config.projectId}/envelope/`;
}

/** Sentry's endpoint for CSP violation reports, which authenticates by the public key in the URL. */
export function securityEndpoint(config: SentryConfig): string {
  const query = new URLSearchParams({
    sentry_key: config.publicKey,
    sentry_environment: config.environment,
  });
  return `https://${config.host}/api/${config.projectId}/security/?${query.toString()}`;
}
