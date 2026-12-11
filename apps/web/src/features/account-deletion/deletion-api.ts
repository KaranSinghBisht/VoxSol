import { getAccessToken } from '@privy-io/react-auth';
import { z } from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { publishDeletionIfCurrent, noteLoadStarted } from './deletion-store';

/** Privy's getAccessToken, the same way the voice screen reads the session. */
export const DELETION_API = { getToken: getAccessToken };

const Due = z.iso.datetime({ offset: false }).nullable();
const Answer = z.object({ deletionDate: Due });
const MeDate = z.object({ deletionDate: Due.optional() });

function readDate(body: unknown): ApiOutcome<string | null> {
  const parsed = Answer.safeParse(body);
  return parsed.success ? ok(parsed.data.deletionDate) : unavailable();
}

/** POST /api/me/deletion. The date the account will be deleted, or null when the body is unusable. */
export function askDeletion(
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<string | null>> {
  return callApi({ path: '/api/me/deletion', method: 'POST', signal, read: readDate }, deps);
}

const NothingToKeep = z.object({ error: z.literal('nothing_to_keep') });

/** What a tap on Keep found: the ask undone, or no ask left to undo. */
export type KeepResult = 'kept' | 'nothing_to_keep';

/** DELETE /api/me/deletion. One tap, with no extra confirmation. */
export function keepDeletion(
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<KeepResult>> {
  return callApi<KeepResult>(
    {
      path: '/api/me/deletion',
      method: 'DELETE',
      signal,
      read: (body) => (Answer.safeParse(body).success ? ok('kept') : unavailable()),
      readError: (status, body) =>
        status === 409 && NothingToKeep.safeParse(body).success ? ok('nothing_to_keep') : null,
    },
    deps,
  );
}

/**
 * Whether a Keep that found nothing to undo means the account is gone: only
 * once its date has passed. Before that, another tab kept it.
 */
export function erasedAlready(due: string, now: number): boolean {
  return now >= Date.parse(due);
}

/**
 * The date on GET /api/me, or null when the field is missing.
 * Undefined when the body is not that shape, so a bad answer is not stored as "no date".
 */
export function deletionDateOf(body: unknown): string | null | undefined {
  const parsed = MeDate.safeParse(body);
  if (!parsed.success) return undefined;
  return parsed.data.deletionDate ?? null;
}

/** What GET /api/me says. Undefined when nothing usable came back. */
export async function loadDeletionDate(
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<string | null | undefined> {
  const outcome = await callApi(
    {
      path: '/api/me',
      signal,
      read: (body) => {
        const date = deletionDateOf(body);
        return date === undefined ? unavailable() : ok(date);
      },
    },
    deps,
  );
  if (outcome.kind !== 'ok') return undefined;
  return outcome.value;
}

/**
 * Asks, after the approval factor when there is one. The prompt's promise
 * is started by the tap, before this is awaited. The date is published only
 * if this click is still the latest thing this browser did.
 */
export async function completeAsk(
  prompted: Promise<void>,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<string | null> {
  const seen = noteLoadStarted();
  await prompted;
  const outcome = await askDeletion(signal, deps);
  if (outcome.kind !== 'ok' || outcome.value === null) return null;
  publishDeletionIfCurrent(seen, outcome.value);
  return outcome.value;
}
