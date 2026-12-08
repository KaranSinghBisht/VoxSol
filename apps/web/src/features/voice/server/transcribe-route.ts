import 'server-only';
import { getAddressBook } from '@voxsol/db';
import { answerOk, refuse } from '@/server/route-answers';
import { writeRoute, type HandlerAnswer, type UserCall, type UserRoute } from '@/server/user-route';
import { base64ToBytes } from '../base64';
import {
  TranscribeRequest,
  VOICE_ERRORS,
  type TranscribeAnswer,
  type VoiceError,
} from '../contract';
import { MAX_TRANSCRIBE_BODY_BYTES, MAX_TRANSCRIPT_LENGTH } from '../limits';
import { readWav } from '../wav';
import { guardedCall } from './spend-guard';
import { resolveTranscript, type TranscriptResolver } from './transcript-resolver';
import { cleanTranscript, holdsAddress } from './transcript-text';
import {
  voiceRoute,
  VOICE_ROUTE_TIMEOUT_MS,
  type VoiceParts,
  type VoiceRouteDeps,
} from './voice-route';

type TranscribeCall = UserCall<TranscribeRequest, undefined, VoiceError>;

/**
 * What was heard, and what the parser made of it with the names in the
 * user's address book. A transcript holding anything like an address is
 * withheld: it is neither shown nor parsed (resolveTranscript refuses it).
 */
async function heard(
  call: TranscribeCall,
  transcript: string,
  seconds: number,
  resolver: TranscriptResolver,
): Promise<TranscribeAnswer> {
  const withheld = holdsAddress(transcript);
  const book = await getAddressBook(call.db, call.user.id);
  const contacts = book.contacts.map((contact) => contact.name);
  const reading = await resolveTranscript(resolver, transcript, { contacts }, call.signal);
  return { transcript: withheld ? '' : transcript, withheld, reading, seconds };
}

/**
 * The handler: this route's own budget, the recording (a WAV the server can
 * measure), the spend guard for its whole seconds, Sarvam, then the
 * reading. Neither the audio nor the transcript is stored or logged.
 */
async function transcribe(
  call: TranscribeCall,
  parts: VoiceParts,
): Promise<HandlerAnswer<VoiceError>> {
  if (!(await parts.budget(call.user.id)).ok) return refuse('rate_limited');
  const wav = base64ToBytes(call.input.audio);
  const length = wav === null ? null : readWav(wav);
  if (wav === null || length === null) return refuse('audio_invalid');
  const guarded = await guardedCall(
    call.db,
    call.user.id,
    { kind: 'speech_to_text', units: length.billedSeconds },
    () => parts.provider.transcribe(wav, call.input.language, call.signal),
    call.log,
  );
  if (guarded.kind === 'refused') return refuse(guarded.error);
  if (!guarded.result.ok) {
    call.log('voice.provider_failed', { call: 'speech_to_text', failure: guarded.result.failure });
    return refuse('transcription_failed');
  }
  const transcript = cleanTranscript(guarded.result.value);
  // NFC can lengthen a few Devanagari letters: still refused past the cap, never cut.
  if (transcript.length > MAX_TRANSCRIPT_LENGTH) return refuse('transcription_failed');
  return answerOk({ ...(await heard(call, transcript, length.billedSeconds, parts.resolver)) });
}

/**
 * POST /api/voice/transcribe: one push-to-talk recording to a transcript
 * and a typed intent (README.md). 404 unless voice is on.
 */
export function transcribeRoute(deps: VoiceRouteDeps = {}): UserRoute {
  return voiceRoute(deps, (parts) =>
    writeRoute<TranscribeRequest, undefined, VoiceError>({
      name: 'voice.transcribe',
      routePath: '/api/voice/transcribe/route',
      errors: VOICE_ERRORS,
      onboarding: 'required',
      input: TranscribeRequest,
      maxBodyBytes: MAX_TRANSCRIBE_BODY_BYTES,
      screening: 'none',
      // A retry is a new recording and a new paid call: the client never repeats one by itself.
      idempotency: 'none',
      timeoutMs: VOICE_ROUTE_TIMEOUT_MS,
      handle: (call) => transcribe(call, parts),
    }),
  );
}
