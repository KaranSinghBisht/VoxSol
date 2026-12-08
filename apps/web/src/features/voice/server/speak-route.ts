import 'server-only';
import { findContactByName } from '@voxsol/db';
import { ContactName } from '@voxsol/intents';
import { describeBalanceDiff, type BalanceDiff } from '@voxsol/spoken-preview';
import { answerOk, refuse } from '@/server/route-answers';
import { writeRoute, type HandlerAnswer, type UserCall, type UserRoute } from '@/server/user-route';
import { bytesToBase64 } from '../base64';
import { SpeakRequest, VOICE_ERRORS, type VoiceError } from '../contract';
import { MAX_SPEECH_LENGTH } from '../limits';
import { fromWirePreview } from '../wire-preview';
import { guardedCall } from './spend-guard';
import {
  voiceRoute,
  VOICE_ROUTE_TIMEOUT_MS,
  type VoiceParts,
  type VoiceRouteDeps,
} from './voice-route';

type SpeakCall = UserCall<SpeakRequest, undefined, VoiceError>;

/** Every contact the preview pays is one in the user's book, by its exact saved name and address. */
async function contactsAreSaved(call: SpeakCall, diff: BalanceDiff): Promise<boolean> {
  for (const movement of diff.movements) {
    if (movement.direction !== 'out' || movement.counterparty.kind !== 'contact') continue;
    const { name, address } = movement.counterparty;
    if (!ContactName.safeParse(name).success) return false;
    const saved = await findContactByName(call.db, call.user.id, name);
    if (saved?.name !== name || saved.address !== address) return false;
  }
  return true;
}

/**
 * The sentence to speak, rebuilt here by @voxsol/spoken-preview from the
 * preview's fields, as the screen builds its own: null when the library
 * refuses them (an unknown mint, a bad amount), a contact isn't the user's
 * saved one, or the sentence is longer than one call may speak.
 */
async function sentenceFor(call: SpeakCall): Promise<string | null> {
  const diff = fromWirePreview(call.input.preview);
  if (!(await contactsAreSaved(call, diff))) return null;
  let sentence: string;
  try {
    sentence = describeBalanceDiff(diff, call.input.language, 'speech');
  } catch {
    // The library refuses input it won't read out: nothing to speak.
    return null;
  }
  return sentence.length > 0 && sentence.length <= MAX_SPEECH_LENGTH ? sentence : null;
}

async function speak(call: SpeakCall, parts: VoiceParts): Promise<HandlerAnswer<VoiceError>> {
  if (!(await parts.budget(call.user.id)).ok) return refuse('rate_limited');
  const sentence = await sentenceFor(call);
  if (sentence === null) return refuse('preview_invalid');
  const guarded = await guardedCall(
    call.db,
    call.user.id,
    { kind: 'text_to_speech', units: sentence.length },
    () => parts.provider.speak(sentence, call.input.language, call.signal),
    call.log,
  );
  if (guarded.kind === 'refused') return refuse(guarded.error);
  if (!guarded.result.ok) {
    call.log('voice.provider_failed', { call: 'text_to_speech', failure: guarded.result.failure });
    return refuse('speech_failed');
  }
  return answerOk({ audio: bytesToBase64(guarded.result.value), format: 'mp3' });
}

/**
 * POST /api/voice/speak: a preview's structured content to VoxSol's AI
 * voice reading it (README.md). The sentence is the library's, never the
 * browser's. 404 unless voice is on.
 */
export function speakRoute(deps: VoiceRouteDeps = {}): UserRoute {
  return voiceRoute(deps, (parts) =>
    writeRoute<SpeakRequest, undefined, VoiceError>({
      name: 'voice.speak',
      routePath: '/api/voice/speak/route',
      errors: VOICE_ERRORS,
      onboarding: 'required',
      input: SpeakRequest,
      maxBodyBytes: 8192,
      screening: 'none',
      idempotency: 'none',
      timeoutMs: VOICE_ROUTE_TIMEOUT_MS,
      handle: (call) => speak(call, parts),
    }),
  );
}
