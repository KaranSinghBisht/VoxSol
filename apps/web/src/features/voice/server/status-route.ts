import 'server-only';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { answerOk } from '@/server/route-answers';
import { readRoute, type UserRoute } from '@/server/user-route';
import { voiceState } from './spend-guard';
import { voiceRoute, type VoiceRouteDeps } from './voice-route';

/**
 * GET /api/voice/status: whether voice is on (404 when it isn't) and
 * whether this user can start a turn now. The signed-in view shows the
 * voice section only after this says "on". Free: no provider call.
 */
export function statusRoute(deps: VoiceRouteDeps = {}): UserRoute {
  return voiceRoute(deps, () =>
    readRoute({
      name: 'voice.status',
      routePath: '/api/voice/status/route',
      errors: KIT_ERRORS,
      onboarding: 'required',
      handle: async (call) =>
        answerOk({ voice: 'on', state: await voiceState(call.db, call.user.id) }),
    }),
  );
}
