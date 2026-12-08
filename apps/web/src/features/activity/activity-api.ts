import { z } from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { ActivityResponse } from './contract';

export type ActivityAnswer =
  | { readonly kind: 'page'; readonly page: ActivityResponse }
  /** No database yet (503 not_configured), or no route (404): the section says it isn't available. */
  | { readonly kind: 'not_available' };

const ErrorBody = z.object({ error: z.string() });

/** Whether an error answer means Activity isn't set up on this deployment. */
function notAvailable(status: number, body: unknown): boolean {
  if (status === 404) return true;
  const parsed = ErrorBody.safeParse(body);
  return status === 503 && parsed.success && parsed.data.error === 'not_configured';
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
      readError: (status, body) =>
        notAvailable(status, body) ? ok({ kind: 'not_available' }) : null,
    },
    deps,
  );
}
