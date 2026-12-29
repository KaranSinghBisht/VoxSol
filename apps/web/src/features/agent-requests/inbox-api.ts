import * as z from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import type { DeclineResult } from './inbox-rows';
import { readInbox, type InboxBody } from './inbox-schema';

const Declined = z.strictObject({ declined: z.literal(true) });
const PausedOn = z.strictObject({ paused: z.literal(true) });
const PausedOff = z.strictObject({ paused: z.literal(false) });
const ErrorBody = z.object({ error: z.string() });

type DeclineAnswer = 'declined' | 'gone';

/** The server refused this user the inbox (a 4xx other than 429): asking again won't change that. */
export const REFUSED = 'refused';

/**
 * GET /api/agent. A body that does not parse is no answer, same as a fault.
 * A refusal (not onboarded, no such route) is its own answer, so the poll
 * stops instead of backing off forever.
 */
export function fetchInbox(
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<InboxBody | typeof REFUSED>> {
  return callApi<InboxBody | typeof REFUSED>(
    {
      path: '/api/agent',
      signal,
      read: (body) => {
        const inbox = readInbox(body);
        return inbox === null ? unavailable() : ok(inbox);
      },
      readError: (status) => (status >= 400 && status < 500 && status !== 429 ? ok(REFUSED) : null),
    },
    deps,
  );
}

/** POST /api/agent/requests/{id}/decline. No body: the route rejects a JSON content type. */
export async function declineRequest(
  id: string,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<DeclineResult> {
  if (!z.uuid().safeParse(id).success) return 'failed';
  const outcome = await callApi<DeclineAnswer>(
    {
      path: `/api/agent/requests/${id}/decline`,
      method: 'POST',
      signal,
      read: (body) => (Declined.safeParse(body).success ? ok('declined') : unavailable()),
      readError: (status, body) => (isGone(status, body) ? ok('gone') : null),
    },
    deps,
  );
  return outcome.kind === 'ok' ? outcome.value : 'failed';
}

function isGone(status: number, body: unknown): boolean {
  const error = ErrorBody.safeParse(body);
  return status === 409 && error.success && error.data.error === 'request_gone';
}

/** POST /api/agent/pause or /resume. Empty body. False when the answer is not the one the route sends. */
export async function postPause(
  action: 'pause' | 'resume',
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<boolean> {
  const pausing = action === 'pause';
  const outcome = await callApi(
    {
      path: pausing ? '/api/agent/pause' : '/api/agent/resume',
      method: 'POST',
      signal,
      read: (body) =>
        (pausing ? PausedOn : PausedOff).safeParse(body).success ? ok(true) : unavailable(),
    },
    deps,
  );
  return outcome.kind === 'ok' && outcome.value;
}
