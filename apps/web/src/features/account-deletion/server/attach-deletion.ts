import 'server-only';
import { DbError, readDeletionDueByPrivy } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { NO_STORE } from '@/features/auth/server/request-auth';
import { describeError } from '@/observability/error-detail';
import { logServerError, type LogValue, type ServerLog } from '@/observability/server-log';
import { getDb } from '@/server/db';
import { dbErrorLogFields } from '@/server/db-response';

/** A signed-in body that already carries onboarding, which is the only shape we add a date to. */
function carriesOnboarding(body: unknown): body is Record<string, unknown> & { userId: string } {
  if (typeof body !== 'object' || body === null) return false;
  if (!('onboarding' in body) || !('userId' in body)) return false;
  return typeof body.userId === 'string';
}

/** A database error by its code; anything else by its class. Never the message. */
function logFields(error: unknown): Record<string, LogValue> {
  if (error instanceof DbError) return dbErrorLogFields(error);
  return { failure: describeError(error) };
}

/**
 * Adds deletionDate to a successful /api/me that already has onboarding.
 * Without a database the body stays { userId }. A failure leaves the body
 * as the session check produced it, so the account screen still opens.
 */
export async function withDeletionDate(
  response: Response,
  readDue: (privyUserId: string) => Promise<Date | null>,
  log: ServerLog = logServerError,
): Promise<Response> {
  if (!response.ok) return response;
  try {
    const body: unknown = await response.clone().json();
    if (!carriesOnboarding(body)) return response;
    const due = await readDue(body.userId);
    const deletionDate = due === null ? null : due.toISOString();
    return Response.json({ ...body, deletionDate }, { status: response.status, headers: NO_STORE });
  } catch (error) {
    log('me.deletion_unreadable', logFields(error));
    return response;
  }
}

/** The due instant for the Privy id, computed in SQL. A missing database is a failure, not a date. */
async function dueFor(env: EnvSource, privyUserId: string): Promise<Date | null> {
  const access = getDb(env);
  if (!access.ok) throw new Error('database');
  return readDeletionDueByPrivy(access.db, privyUserId);
}

/** GET /api/me, then the deletion date when the session body has onboarding. */
export function attachDeletionDate(pending: Promise<Response>, env: EnvSource): Promise<Response> {
  return pending.then((response) =>
    withDeletionDate(response, (privyUserId) => dueFor(env, privyUserId)),
  );
}
