import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { OnboardingErrorBody, OnboardingResponse, type OnboardingRequest } from './contract';
import { readOnboarding, type OnboardingAnswer } from './onboarding-check';
import { saveProblemOf, type SaveAnswer } from './run-first-use';

/** GET /api/me, read for the onboarding state of `userId`. */
export function fetchOnboarding(
  userId: string,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<OnboardingAnswer>> {
  return callApi({ path: '/api/me', signal, read: (body) => readOnboarding(body, userId) }, deps);
}

/** A fixed error code from POST /api/onboarding, as the screen explains it, or null. */
function readSaveError(_status: number, body: unknown): ApiOutcome<SaveAnswer> | null {
  const parsed = OnboardingErrorBody.safeParse(body);
  return parsed.success ? ok(saveProblemOf(parsed.data.error)) : null;
}

/** POST /api/onboarding: stores the signed first-use statement. */
export function saveFirstUse(
  request: OnboardingRequest,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<SaveAnswer>> {
  return callApi(
    {
      path: '/api/onboarding',
      method: 'POST',
      body: request,
      signal,
      read: (body) => (OnboardingResponse.safeParse(body).success ? ok('saved') : unavailable()),
      readError: readSaveError,
    },
    deps,
  );
}
