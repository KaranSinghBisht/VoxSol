import 'server-only';
import { holdsAddress, parseCommand } from '@voxsol/commands';
import { getAddressBook } from '@voxsol/db';
import type { Intent } from '@voxsol/intents';
import type { EnvSource } from '@/features/auth/public-env';
import { guardedCall } from '@/features/voice/server/spend-guard';
import { resolveTranscript } from '@/features/voice/server/transcript-resolver';
import { voiceOff } from '@/features/voice/server/voice-config';
import { createRequestBudget, type RequestBudget } from '@/security/request-budget';
import { answerOk, methodNotAllowed, refuse } from '@/server/route-answers';
import type { RouteContext, RouteDeps, UserCall, UserRoute } from '@/server/user-route';
import { writeRoute, type HandlerAnswer } from '@/server/user-route';
import { ASK_ERRORS, AskRequest, type AskError } from '../contract';
import { readAskConfig, type AskConfig } from './ask-config';
import { createAskModel, reservedTokens, type AskModel } from './ask-model';

/** Model calls per user, on top of the kit's write budget and the spend guard. */
export const ASK_CALL_LIMITS = { burst: 4, perMinute: 8 } as const;
const ASK_ROUTE_TIMEOUT_MS = 9_000;

export interface AskRouteDeps {
  readonly modelFor?: (config: AskConfig) => AskModel;
  readonly budget?: RequestBudget;
}

type AskCall = UserCall<AskRequest, undefined, AskError>;

/**
 * What the rules make of the words, when that is the answer: they understood
 * them, or refused them for a reason. The rules' own reason always stands (a
 * missing amount, two people, an address): the model is never asked to
 * overrule it. Null only when they understood nothing at all.
 */
export function byRules(text: string, contacts: readonly string[]): Intent | null {
  if (holdsAddress(text)) return { type: 'unknown', reason: 'unsupported_action' };
  const reading = parseCommand(text, { contacts: [...contacts] });
  return reading.type === 'unknown' && reading.reason === 'not_understood' ? null : reading;
}

async function readAsk(
  call: AskCall,
  model: AskModel,
  budget: RequestBudget,
): Promise<HandlerAnswer<AskError>> {
  const { text } = call.input;
  const book = await getAddressBook(call.db, call.user.id);
  const contacts = book.contacts.map((contact) => contact.name);
  const rules = byRules(text, contacts);
  if (rules !== null) return answerOk({ reading: rules });
  if (!(await budget(call.user.id)).ok) return refuse('rate_limited');
  const guarded = await guardedCall(
    call.db,
    call.user.id,
    { kind: 'language_model', units: reservedTokens(text) },
    () => model.read(text, call.signal),
    call.log,
    (answer) => answer.tokens,
  );
  if (guarded.kind === 'refused') {
    return refuse(guarded.error === 'voice_daily_limit' ? 'ask_daily_limit' : 'ask_budget_spent');
  }
  const { result } = guarded;
  if (!result.ok) {
    call.log('ask.provider_failed', { call: 'language_model', failure: result.failure });
    return refuse('ask_failed');
  }
  // Held to the same rules as a heard command: a typed intent, a beta token, a saved contact.
  const resolver = () => Promise.resolve(result.value.intent);
  const reading = await resolveTranscript(resolver, text, { contacts }, call.signal);
  return answerOk({ reading });
}

/**
 * POST /api/ask/read: what a language model makes of a request the rules
 * could not read. A suggestion only (contract.ts). Neither the words nor
 * the answer is stored or logged. 404 unless the switch is on.
 */
export function askRoute(deps: AskRouteDeps = {}): UserRoute {
  const budget = deps.budget ?? createRequestBudget(ASK_CALL_LIMITS);
  const modelFor = deps.modelFor ?? ((config: AskConfig) => createAskModel(config));
  return (request: Request, routeDeps: RouteDeps, context?: RouteContext) => {
    const config = readAskConfig(routeDeps.env);
    if (config === null) return Promise.resolve(voiceOff());
    const route = writeRoute<AskRequest, undefined, AskError>({
      name: 'ask.read',
      routePath: '/api/ask/read/route',
      errors: ASK_ERRORS,
      onboarding: 'required',
      input: AskRequest,
      screening: 'none',
      idempotency: 'none',
      timeoutMs: ASK_ROUTE_TIMEOUT_MS,
      handle: (call) => readAsk(call, modelFor(config), budget),
    });
    return route(request, routeDeps, context);
  };
}

/** Any other method: 404 while the model is off, 405 in JSON while it is on. */
export function otherAskMethod(env: EnvSource): Response {
  return readAskConfig(env) === null ? voiceOff() : methodNotAllowed('POST');
}
