import type { Intent } from '@voxsol/intents';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable } from '@/features/auth/api-outcome';
import { AskAnswer } from './contract';

/**
 * POST /api/ask/read: what the model makes of words the rules could not
 * read. Null for anything but a usable answer (switched off, a limit
 * reached, no answer, signed out): Ask then says what its rules said.
 */
export async function askModel(
  text: string,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<Intent | null> {
  const outcome = await callApi<Intent>(
    {
      path: '/api/ask/read',
      method: 'POST',
      body: { text },
      signal,
      read: (body) => {
        const parsed = AskAnswer.safeParse(body);
        return parsed.success ? ok(parsed.data.reading) : unavailable();
      },
    },
    deps,
  );
  return outcome.kind === 'ok' ? outcome.value : null;
}
