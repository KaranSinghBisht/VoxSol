import { handleJobRequest, methodNotAllowed } from '@/features/jobs/server/job-handler';
import { sanctionsRefreshJob } from '@/features/jobs/server/sanctions-refresh-job';

/**
 * The longest a function may run on Vercel's free plan (Hobby, Fluid
 * compute): 300 seconds. Work after the response (the log's database
 * copies) shares it.
 */
export const maxDuration = 300;

/**
 * Downloads OFAC's sanctions list and replaces the stored one if it passes
 * every check. Runs only for `Authorization: Bearer <CRON_SECRET>`. The
 * logic and its tests live in features/jobs (README.md lists the schedule
 * and what an alert means).
 */
export function GET(request: Request): Promise<Response> {
  return handleJobRequest(request, sanctionsRefreshJob(), { env: process.env });
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
