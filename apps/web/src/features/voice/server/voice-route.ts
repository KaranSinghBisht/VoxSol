import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { aiPausedByApp } from '@/features/agent-requests/server/ai-paused';
import { createRequestBudget, type RequestBudget } from '@/security/request-budget';
import { methodNotAllowed } from '@/server/route-answers';
import type { RouteContext, RouteDeps, UserRoute } from '@/server/user-route';
import { createSarvamProvider, type SpeechProvider } from './sarvam-client';
import { ruleResolver, type TranscriptResolver } from './transcript-resolver';
import { readVoiceConfig, voiceOff, type VoiceConfig } from './voice-config';

/**
 * Paid calls per user, on top of the kit's write budget and the spend
 * guard: 3 back to back, then 6 a minute, for each of the two paid routes.
 * Per server instance, like the kit's budgets; the spend guard, which is in
 * the database, is what bounds the money across instances.
 */
export const VOICE_CALL_LIMITS = { burst: 3, perMinute: 6 } as const;

/** How long a voice route's handler waits on the provider and the database. */
export const VOICE_ROUTE_TIMEOUT_MS = 12_000;

/** What a voice route is built from. Each has a live default; tests pass fakes. */
export interface VoiceRouteDeps {
  /** The provider for this deployment's key; Sarvam by default. */
  readonly providerFor?: (config: VoiceConfig) => SpeechProvider;
  /** From a transcript to an intent; the rule-based parser by default. */
  readonly resolver?: TranscriptResolver;
  /** This route's own per-user budget; a new in-memory one by default. */
  readonly budget?: RequestBudget;
}

export interface VoiceParts {
  readonly provider: SpeechProvider;
  readonly resolver: TranscriptResolver;
  readonly budget: RequestBudget;
}

/**
 * A voice route: 404 (as if it didn't exist) unless voice is on in this
 * request's environment, then the kit route `build` makes with the parts.
 * Nothing is read, checked or logged while voice is off.
 */
export function voiceRoute(
  deps: VoiceRouteDeps,
  build: (parts: VoiceParts) => UserRoute,
): UserRoute {
  const budget = deps.budget ?? createRequestBudget(VOICE_CALL_LIMITS);
  const providerFor = deps.providerFor ?? ((config: VoiceConfig) => createSarvamProvider(config));
  const resolver = deps.resolver ?? ruleResolver;
  return (request: Request, routeDeps: RouteDeps, context?: RouteContext) => {
    if (aiPausedByApp(routeDeps.env)) return Promise.resolve(voiceOff());
    const config = readVoiceConfig(routeDeps.env);
    if (config === null) return Promise.resolve(voiceOff());
    return build({ provider: providerFor(config), resolver, budget })(request, routeDeps, context);
  };
}

/** Any other method on a voice route: 404 while voice is off, 405 in JSON while it is on. */
export function otherVoiceMethod(env: EnvSource, allow: string): Response {
  if (aiPausedByApp(env) || readVoiceConfig(env) === null) return voiceOff();
  return methodNotAllowed(allow);
}
