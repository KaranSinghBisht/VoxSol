import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '../../base64';
import { MAX_SPEECH_LENGTH, MAX_SPOKEN_AUDIO_BYTES, MAX_TRANSCRIPT_LENGTH } from '../../limits';
import { encodeWav } from '../../wav';
import {
  createSarvamProvider,
  SARVAM_STT_URL,
  SARVAM_TTS_URL,
  SPEAKERS,
  type ProviderResult,
} from '../sarvam-client';

/** Not a real key: the shape the config accepts. */
const KEY = 'test-sarvam-key-not-real-0000';
const WAV = encodeWav(new Int16Array(16_000));
/** An MP3 frame header, then silence: what looksLikeMp3 takes. */
const MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0, 0, 0, 0]);

type FetchCall = [string, RequestInit];

function fakeFetch(answer: () => Response | Promise<Response>) {
  return vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(answer()),
  );
}

function jsonAnswer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function provider(fetchImpl: ReturnType<typeof fakeFetch>) {
  return createSarvamProvider({ sarvamKey: KEY }, fetchImpl as unknown as typeof fetch);
}

const NO_STOP = new AbortController().signal;

function failure(result: ProviderResult<unknown>) {
  return result.ok ? 'ok' : [result.failure, result.billed];
}

describe('speech to text', () => {
  it('posts the WAV as a form, with the key in its header and nowhere else', async () => {
    const fetchImpl = fakeFetch(() => jsonAnswer({ request_id: 'r', transcript: 'Mom ko bhejo' }));
    const result = await provider(fetchImpl).transcribe(WAV, 'hi', NO_STOP);
    expect(result).toEqual({ ok: true, value: 'Mom ko bhejo' });
    const [url, init] = fetchImpl.mock.calls[0] as FetchCall;
    expect(url).toBe(SARVAM_STT_URL);
    expect(url).not.toContain(KEY);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('api-subscription-key')).toBe(KEY);
    const form = init.body as FormData;
    expect([form.get('model'), form.get('mode'), form.get('language_code')]).toEqual([
      'saaras:v4',
      'translit',
      'hi-IN',
    ]);
    expect(JSON.parse(form.get('keyterms') as string)).toEqual(['SOL', 'Solana', 'USDC', 'USDT']);
    const file = form.get('file') as File;
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(WAV);
    expect(file.type).toBe('audio/wav');
  });

  it('asks for English with an English page, in the mode that keeps its words apart', async () => {
    const fetchImpl = fakeFetch(() => jsonAnswer({ transcript: 'send 5 USDC to Mom' }));
    await provider(fetchImpl).transcribe(WAV, 'en', NO_STOP);
    const [, init] = fetchImpl.mock.calls[0] as FetchCall;
    const form = init.body as FormData;
    expect([form.get('mode'), form.get('language_code')]).toEqual(['transcribe', 'en-IN']);
  });

  it.each([
    ['not JSON', () => new Response('<html>', { status: 200 })],
    ['no transcript', () => jsonAnswer({ request_id: 'r' })],
    ['a transcript that is not text', () => jsonAnswer({ transcript: 5 })],
    [
      'a transcript past the cap',
      () => jsonAnswer({ transcript: 'a'.repeat(MAX_TRANSCRIPT_LENGTH + 1) }),
    ],
    [
      'a body declared too large',
      () => new Response('{}', { status: 200, headers: { 'content-length': '999999' } }),
    ],
    ['a body that grows too large', () => new Response(`{"transcript":"${'a'.repeat(70_000)}"}`)],
  ])('takes %s as malformed, and as billed', async (_name, answer) => {
    const result = await provider(fakeFetch(answer)).transcribe(WAV, 'hi', NO_STOP);
    expect(failure(result)).toEqual(['malformed', true]);
  });

  it.each([
    // Turned away before the content is processed: never billed.
    [401, 'refused', false],
    [402, 'refused', false],
    [403, 'refused', false],
    [429, 'rate_limited', false],
    // Refused on the content, which may still be billed: the charge is kept.
    [400, 'refused', true],
    [404, 'refused', true],
    [413, 'refused', true],
    [422, 'refused', true],
    [500, 'upstream', true],
    [503, 'upstream', true],
  ] as const)('turns a %i into %s (billed: %s), its body unread', async (status, kind, billed) => {
    const body = { error: { message: `secret ${KEY}`, code: 'invalid_request_error' } };
    const result = await provider(fakeFetch(() => jsonAnswer(body, status))).transcribe(
      WAV,
      'hi',
      NO_STOP,
    );
    expect(result).toEqual({ ok: false, failure: kind, billed });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('gives up when the caller aborts, as a timeout that may have been billed', async () => {
    const stop = new AbortController();
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
          stop.abort();
        }),
    );
    const result = await createSarvamProvider(
      { sarvamKey: KEY },
      fetchImpl as unknown as typeof fetch,
    ).transcribe(WAV, 'hi', stop.signal);
    expect(failure(result)).toEqual(['timeout', true]);
  });

  it('turns a network failure into a fixed result', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError('fetch failed')));
    const result = await createSarvamProvider({ sarvamKey: KEY }, fetchImpl).transcribe(
      WAV,
      'hi',
      NO_STOP,
    );
    expect(failure(result)).toEqual(['network', true]);
  });
});

describe('text to speech', () => {
  it('posts our sentence as JSON with the voice and MP3 out, and returns the audio', async () => {
    const fetchImpl = fakeFetch(() =>
      jsonAnswer({ request_id: 'r', audios: [bytesToBase64(MP3)] }),
    );
    const result = await provider(fetchImpl).speak('आप Mummy को एक USDC भेजेंगे।', 'hi', NO_STOP);
    expect(result).toEqual({ ok: true, value: MP3 });
    const [url, init] = fetchImpl.mock.calls[0] as FetchCall;
    expect(url).toBe(SARVAM_TTS_URL);
    const headers = new Headers(init.headers);
    expect([headers.get('api-subscription-key'), headers.get('content-type')]).toEqual([
      KEY,
      'application/json',
    ]);
    expect(JSON.parse(init.body as string)).toEqual({
      text: 'आप Mummy को एक USDC भेजेंगे।',
      language_code: 'hi-IN',
      model: 'bulbul:v4-flash',
      speaker: SPEAKERS.hi,
      output_audio_codec: 'mp3',
    });
  });

  it('never calls for an empty sentence or one past the cap', async () => {
    const fetchImpl = fakeFetch(() => jsonAnswer({ audios: [bytesToBase64(MP3)] }));
    expect(failure(await provider(fetchImpl).speak('', 'en', NO_STOP))).toEqual(['refused', false]);
    const long = 'a'.repeat(MAX_SPEECH_LENGTH + 1);
    expect(failure(await provider(fetchImpl).speak(long, 'en', NO_STOP))).toEqual([
      'refused',
      false,
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['no audio', { audios: [] }],
    ['two audios', { audios: [bytesToBase64(MP3), bytesToBase64(MP3)] }],
    ['an empty audio', { audios: [''] }],
    ['audio that is not base64', { audios: ['***'] }],
    ['a WAV where MP3 was asked for', { audios: [bytesToBase64(WAV)] }],
    ['text in place of audio', { audios: [bytesToBase64(new TextEncoder().encode('<html>'))] }],
    [
      'audio past the cap',
      { audios: [bytesToBase64(new Uint8Array(MAX_SPOKEN_AUDIO_BYTES + 3).fill(0xff))] },
    ],
  ])('takes %s as malformed', async (_name, body) => {
    const result = await provider(fakeFetch(() => jsonAnswer(body))).speak('one', 'en', NO_STOP);
    expect(failure(result)).toEqual(['malformed', true]);
  });

  it('takes spent credit as costing nothing, and a refused request as maybe billed', async () => {
    const spent = await provider(fakeFetch(() => jsonAnswer({}, 402))).speak('one', 'en', NO_STOP);
    expect(spent).toEqual({ ok: false, failure: 'refused', billed: false });
    const bad = await provider(fakeFetch(() => jsonAnswer({}, 400))).speak('one', 'en', NO_STOP);
    expect(bad).toEqual({ ok: false, failure: 'refused', billed: true });
  });
});
