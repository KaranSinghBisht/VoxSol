/// <reference types="node" />
/**
 * Confirms Sarvam's live answers against what the voice routes expect
 * (server/sarvam-answers.ts and server/sarvam-client.ts). Run it yourself,
 * once, with the key in the environment and nothing echoed:
 *
 *   read -rs SARVAM_API_KEY && export SARVAM_API_KEY
 *   pnpm --filter @voxsol/web voice:shape
 *   unset SARVAM_API_KEY
 *
 * It makes four small paid calls (about Rs 0.30 of prepaid credit): speech
 * of a fixed Hindi command as MP3 and as a 16 kHz WAV, an English one, then
 * a transcription of that WAV, and one request Sarvam must refuse (an
 * unknown model, which costs nothing). It prints field names and types,
 * yes/no answers, the error code word, and the transcript of our own fixed
 * sentence. Never the key, a request ID, an error message or any audio.
 * Node runs this file as it is, so it imports nothing.
 */

const STT_URL = 'https://api.sarvam.ai/speech-to-text';
const TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const TIMEOUT_MS = 15_000;
const HINDI = 'मम्मी को पांच सौ रुपये भेजो';
const ENGLISH = 'Send five USDC to Mom.';

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** Every path in `value` with its type, never its value. */
function shapeOf(value: unknown, path = 'answer', out: string[] = []): string[] {
  if (Array.isArray(value)) {
    out.push(`${path}: array(${String(value.length)})`);
    if (value.length > 0) shapeOf(value[0], `${path}[]`, out);
  } else if (value !== null && typeof value === 'object') {
    out.push(`${path}: object`);
    for (const [key, item] of Object.entries(value)) shapeOf(item, `${path}.${key}`, out);
  } else {
    out.push(`${path}: ${value === null ? 'null' : typeof value}`);
  }
  return out;
}

async function post(url: string, key: string, body: BodyInit, json: boolean) {
  const headers: Record<string, string> = { 'api-subscription-key': key };
  if (json) headers['content-type'] = 'application/json';
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    // Not JSON: reported as such below.
  }
  return { status: response.status, parsed };
}

function speechBody(text: string, language: string, speaker: string, codec: string): string {
  return JSON.stringify({
    text,
    language_code: language,
    model: 'bulbul:v4-flash',
    speaker,
    output_audio_codec: codec,
    ...(codec === 'wav' ? { speech_sample_rate: 16_000 } : {}),
  });
}

function firstAudio(parsed: unknown): Uint8Array | null {
  if (parsed === null || typeof parsed !== 'object' || !('audios' in parsed)) return null;
  const audios = parsed.audios;
  if (!Array.isArray(audios) || typeof audios[0] !== 'string') return null;
  return new Uint8Array(Buffer.from(audios[0], 'base64'));
}

/** The WAV header fields the routes check (wav.ts), as yes/no and numbers. */
function describeWav(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) =>
    Buffer.from(bytes.subarray(offset, offset + 4)).toString('latin1');
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 'not a RIFF/WAVE file';
  const fields = [
    `fmt chunk at 12: ${String(tag(12) === 'fmt ')}`,
    `PCM: ${String(view.getUint16(20, true) === 1)}`,
    `channels: ${String(view.getUint16(22, true))}`,
    `rate: ${String(view.getUint32(24, true))}`,
    `bits: ${String(view.getUint16(34, true))}`,
    `data chunk at 36: ${String(tag(36) === 'data')}`,
  ];
  return fields.join(', ');
}

async function speech(key: string): Promise<Uint8Array | null> {
  const mp3 = await post(
    TTS_URL,
    key,
    speechBody(HINDI, 'hi-IN', 'ishita_hi_banking', 'mp3'),
    true,
  );
  say(`\nText to speech, Hindi, MP3: HTTP ${String(mp3.status)}`);
  for (const line of shapeOf(mp3.parsed)) say(`  ${line}`);
  const mp3Bytes = firstAudio(mp3.parsed);
  if (mp3Bytes !== null) {
    const [a = 0, b = 0, c = 0] = mp3Bytes;
    const looks = (a === 0x49 && b === 0x44 && c === 0x33) || (a === 0xff && (b & 0xe0) === 0xe0);
    say(`  audio bytes: ${String(mp3Bytes.length)}, starts as MP3: ${String(looks)}`);
  }
  const english = await post(
    TTS_URL,
    key,
    speechBody(ENGLISH, 'en-IN', 'ishita_en_customer', 'mp3'),
    true,
  );
  say(`Text to speech, English (ishita_en_customer): HTTP ${String(english.status)}`);
  const wav = await post(
    TTS_URL,
    key,
    speechBody(HINDI, 'hi-IN', 'ishita_hi_banking', 'wav'),
    true,
  );
  say(`Text to speech, Hindi, WAV at 16 kHz: HTTP ${String(wav.status)}`);
  const wavBytes = firstAudio(wav.parsed);
  if (wavBytes !== null) say(`  ${describeWav(wavBytes)}`);
  return wavBytes;
}

async function transcription(key: string, wav: Uint8Array): Promise<void> {
  const form = new FormData();
  form.append('file', new Blob([wav.slice()], { type: 'audio/wav' }), 'command.wav');
  form.append('model', 'saaras:v4');
  form.append('mode', 'codemix');
  form.append('language_code', 'hi-IN');
  form.append('keyterms', JSON.stringify(['SOL', 'Solana', 'USDC', 'USDT', 'VoxSol']));
  const heard = await post(STT_URL, key, form, false);
  say(`\nSpeech to text, codemix: HTTP ${String(heard.status)}`);
  for (const line of shapeOf(heard.parsed)) say(`  ${line}`);
  const parsed = heard.parsed as { transcript?: unknown } | null;
  if (typeof parsed?.transcript === 'string') {
    say(
      `  transcript of our sentence (${String(parsed.transcript.length)} characters): ${parsed.transcript}`,
    );
  }
}

async function refusal(key: string): Promise<void> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(44)], { type: 'audio/wav' }), 'empty.wav');
  form.append('model', 'saaras:v0');
  const refused = await post(STT_URL, key, form, false);
  say(`\nA request Sarvam must refuse: HTTP ${String(refused.status)}`);
  for (const line of shapeOf(refused.parsed)) say(`  ${line}`);
  const error = (refused.parsed as { error?: { code?: unknown } } | null)?.error;
  if (typeof error?.code === 'string') say(`  error code: ${error.code}`);
}

async function main(): Promise<number> {
  const key = process.env.SARVAM_API_KEY ?? '';
  if (!/^[\x21-\x7e]{16,256}$/.test(key)) {
    say(
      'SARVAM_API_KEY is missing or not in the shape the app accepts (16 to 256 visible characters).',
    );
    return 1;
  }
  say('The key is in the shape the app accepts. It is not printed.');
  const wav = await speech(key);
  if (wav !== null) await transcription(key, wav);
  await refusal(key);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    say(`Failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    process.exitCode = 1;
  },
);
