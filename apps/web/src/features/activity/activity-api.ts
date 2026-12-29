import * as z from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { ActivityResponse } from './contract';

export type ActivityAnswer =
  | { readonly kind: 'page'; readonly page: ActivityResponse }
  /** No database yet (503 not_configured), or no route (404): the section says it isn't available. */
  | { readonly kind: 'not_available' }
  /** The cursor wasn't one this server handed out recently (410 cursor_expired): start again. */
  | { readonly kind: 'expired' };

const ErrorBody = z.object({ error: z.string() });

/** What an error answer means for the section, or null for the usual failure. */
function errorAnswer(status: number, body: unknown): ActivityAnswer | null {
  if (status === 404) return { kind: 'not_available' };
  const parsed = ErrorBody.safeParse(body);
  const error = parsed.success ? parsed.data.error : null;
  if (status === 503 && error === 'not_configured') return { kind: 'not_available' };
  return status === 410 && error === 'cursor_expired' ? { kind: 'expired' } : null;
}

/** The page's path: the cursor is the only thing the route takes. */
export function activityPath(cursor: string | null): string {
  return cursor === null
    ? '/api/activity'
    : `/api/activity?${new URLSearchParams({ cursor }).toString()}`;
}

/** GET /api/activity: one page, from `cursor` when given. */
export function fetchActivityPage(
  cursor: string | null,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<ActivityAnswer>> {
  return callApi<ActivityAnswer>(
    {
      path: activityPath(cursor),
      signal,
      read: (body) => {
        const parsed = ActivityResponse.safeParse(body);
        return parsed.success ? ok({ kind: 'page', page: parsed.data }) : unavailable();
      },
      readError: (status, body) => {
        const answer = errorAnswer(status, body);
        return answer === null ? null : ok(answer);
      },
    },
    deps,
  );
}
