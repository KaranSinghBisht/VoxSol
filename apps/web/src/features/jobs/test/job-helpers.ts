import { vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import type { Job, JobLoggers, JobOutcome, JobRequestDeps } from '../server/job-handler';

/** A made-up secret in the accepted shape. Not a real one. */
export const SECRET = 'smoke0test0secret0not0real0000000000000000000000000000000000000000';
export const ENV = { CRON_SECRET: SECRET };

export function jobRequest(authorization?: string): Request {
  const headers = authorization === undefined ? undefined : { authorization };
  return new Request('https://voxsol.app/api/jobs/example', { headers });
}

export const AUTHORIZED = `Bearer ${SECRET}`;

export function loggers() {
  return {
    info: vi.fn<ServerLog>(),
    warn: vi.fn<ServerLog>(),
    error: vi.fn<ServerLog>(),
  } satisfies JobLoggers;
}

/** Handler deps with stand-in loggers and reporter. */
export function deps(env: JobRequestDeps['env'] = ENV) {
  const log = loggers();
  const report = vi.fn<NonNullable<JobRequestDeps['report']>>(() => Promise.resolve());
  return { env, log, report };
}

/** A job that answers with `outcome`, counting its runs. */
export function fakeJob(outcome: JobOutcome | Error) {
  const run = vi.fn<Job['run']>(() =>
    outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
  );
  const job: Job = { name: 'housekeeping', routePath: '/api/jobs/housekeeping/route', run };
  return { job, run };
}

export async function read(response: Response): Promise<[number, unknown, string | null]> {
  return [response.status, await response.json(), response.headers.get('cache-control')];
}
