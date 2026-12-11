import { readSpendStanding, spendCost, SPEND_RULES } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { describeBalanceDiff } from '@voxsol/spoken-preview';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RequestBudget } from '@/security/request-budget';
import {
  ENV,
  get,
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { bytesToBase64 } from '../../base64';
import { fromWirePreview } from '../../wire-preview';
import { speakRoute } from '../speak-route';
import { statusRoute } from '../status-route';
import { transcribeRoute } from '../transcribe-route';
import { otherVoiceMethod, type VoiceRouteDeps } from '../voice-route';
import { fakeProvider, MP3, previewToMom, recording, TEST_KEY, userWithMom } from './fixtures';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const ON = { ...ENV, VOICE_ENABLED: '1', SARVAM_API_KEY: TEST_KEY };
const NOT_FOUND = [404, { error: 'not_found' }, 'no-store'];
const open: RequestBudget = () => ({ ok: true });

function routes(provider = fakeProvider(), extra: Partial<VoiceRouteDeps> = {}) {
  const deps: VoiceRouteDeps = { providerFor: () => provider, budget: open, ...extra };
  return { transcribe: transcribeRoute(deps), speak: speakRoute(deps), status: statusRoute(deps) };
}

function depsWith(env: Readonly<Record<string, string>>) {
  return { ...routeDeps(privy, database.app).deps, env };
}

/** A signed-in user with Mom saved, and a token for them. */
async function signedIn() {
  const { privyUserId, user } = await userWithMom(database.app);
  return { user, token: await privy.tokenFor(privyUserId) };
}

describe('with the switch off', () => {
  it.each([
    ['unset', ENV],
    ['"0"', { ...ENV, VOICE_ENABLED: '0', SARVAM_API_KEY: TEST_KEY }],
    ['"true"', { ...ENV, VOICE_ENABLED: 'true', SARVAM_API_KEY: TEST_KEY }],
    ['empty', { ...ENV, VOICE_ENABLED: '', SARVAM_API_KEY: TEST_KEY }],
    ['" 1"', { ...ENV, VOICE_ENABLED: ' 1', SARVAM_API_KEY: TEST_KEY }],
    ['"1" and a newline', { ...ENV, VOICE_ENABLED: '1\n', SARVAM_API_KEY: TEST_KEY }],
    ['on without a key', { ...ENV, VOICE_ENABLED: '1' }],
    [
      'on with a key holding a space',
      { ...ENV, VOICE_ENABLED: '1', SARVAM_API_KEY: 'a b c d e f g h i j' },
    ],
    ['on, with the app pause set', { ...ON, AI_PAUSED: '1' }],
  ])('every route answers 404 when the switch is %s, before any token check', async (_n, env) => {
    const provider = fakeProvider();
    const { transcribe, speak, status } = routes(provider);
    const { token } = await signedIn();
    const deps = depsWith(env);
    const body = { language: 'en', audio: recording(1) };
    expect(
      await read(await transcribe(post('/api/voice/transcribe', body, { token }), deps)),
    ).toEqual(NOT_FOUND);
    expect(await read(await transcribe(post('/api/voice/transcribe', body), deps))).toEqual(
      NOT_FOUND,
    );
    expect(await read(await speak(post('/api/voice/speak', {}, { token }), deps))).toEqual(
      NOT_FOUND,
    );
    expect(await read(await status(get('/api/voice/status', token), deps))).toEqual(NOT_FOUND);
    expect(await read(otherVoiceMethod(env, 'POST'))).toEqual(NOT_FOUND);
    expect(provider.transcribe).not.toHaveBeenCalled();
  });
});

describe('with the switch on', () => {
  it('asks for a token, and answers any other method 405', async () => {
    const { transcribe } = routes();
    const answer = await transcribe(post('/api/voice/transcribe', {}), depsWith(ON));
    expect((await read(answer))[0]).toBe(401);
    expect((await read(otherVoiceMethod(ON, 'POST')))[0]).toBe(405);
  });

  it('says voice is on and the user can use it', async () => {
    const { status } = routes();
    const { token } = await signedIn();
    expect(await read(await status(get('/api/voice/status', token), depsWith(ON)))).toEqual([
      200,
      { voice: 'on', state: 'ready' },
      'no-store',
    ]);
  });

  it('refuses a user who has not finished first use', async () => {
    const { transcribe } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const request = post(
      '/api/voice/transcribe',
      { language: 'en', audio: recording(1) },
      { token },
    );
    expect((await read(await transcribe(request, depsWith(ON))))[1]).toEqual({
      error: 'onboarding_required',
    });
  });
});

describe('POST /api/voice/transcribe', () => {
  it('answers the transcript and the parser’s reading, and charges the seconds heard', async () => {
    const provider = fakeProvider();
    const { transcribe } = routes(provider);
    const { user, token } = await signedIn();
    const request = post(
      '/api/voice/transcribe',
      { language: 'hi', audio: recording(2.5) },
      { token },
    );
    expect(await read(await transcribe(request, depsWith(ON)))).toEqual([
      200,
      {
        transcript: 'Mom ko 5 USDC bhejo',
        withheld: false,
        reading: {
          type: 'send',
          contact: 'Mom',
          token: 'USDC',
          amount: { value: '5', unit: 'token' },
        },
        seconds: 3,
      },
      'no-store',
    ]);
    expect(provider.transcribe.mock.calls[0]?.[1]).toBe('hi');
    const standing = await readSpendStanding(database.app, user.id);
    expect(standing.daySpent).toBe(spendCost('speech_to_text', 3));
  });

  it('withholds a transcript holding an address, and refuses to read it', async () => {
    const said = 'Mom ko 5 USDC bhejo 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
    const { transcribe } = routes(fakeProvider({ ok: true, value: said }));
    const { token } = await signedIn();
    const request = post(
      '/api/voice/transcribe',
      { language: 'en', audio: recording(1) },
      { token },
    );
    const [status, body] = await read(await transcribe(request, depsWith(ON)));
    expect([status, body]).toEqual([
      200,
      {
        transcript: '',
        withheld: true,
        reading: { type: 'unknown', reason: 'unsupported_action' },
        seconds: 1,
      },
    ]);
  });

  it.each([
    ['not base64', '***'],
    [
      'not a WAV',
      bytesToBase64(new TextEncoder().encode('RIFF but not really a wave file at all..')),
    ],
    ['a tap', recording(0.2)],
  ])('refuses %s without calling the provider or charging', async (_name, audio) => {
    const provider = fakeProvider();
    const { transcribe } = routes(provider);
    const { user, token } = await signedIn();
    const request = post('/api/voice/transcribe', { language: 'en', audio }, { token });
    const [status, body] = await read(await transcribe(request, depsWith(ON)));
    expect([status, body]).toEqual(
      audio === '***' ? [400, { error: 'invalid_request' }] : [422, { error: 'audio_invalid' }],
    );
    expect(provider.transcribe).not.toHaveBeenCalled();
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(0);
  });

  it('refuses a recording past the cap before reading it', async () => {
    const { transcribe } = routes();
    const { token } = await signedIn();
    const request = post(
      '/api/voice/transcribe',
      { language: 'en', audio: recording(16) },
      { token },
    );
    expect((await read(await transcribe(request, depsWith(ON))))[1]).toEqual({
      error: 'invalid_request',
    });
  });

  it('settles a refused call to nothing, and keeps the charge for one that may have cost', async () => {
    const { user, token } = await signedIn();
    const refused = routes(fakeProvider({ ok: false, failure: 'refused', billed: false }));
    const body = { language: 'en', audio: recording(2) };
    const first = await refused.transcribe(
      post('/api/voice/transcribe', body, { token }),
      depsWith(ON),
    );
    expect(await read(first)).toEqual([502, { error: 'transcription_failed' }, 'no-store']);
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(0);
    const timedOut = routes(fakeProvider({ ok: false, failure: 'timeout', billed: true }));
    await timedOut.transcribe(post('/api/voice/transcribe', body, { token }), depsWith(ON));
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(
      spendCost('speech_to_text', 2),
    );
  });

  it('refuses with a fixed code once the user’s day is spent, without calling', async () => {
    const provider = fakeProvider();
    const { transcribe, status } = routes(provider);
    const { user, token } = await signedIn();
    await database.asOwner(
      (sql) => sql`
        insert into voxsol.spend_daily (user_id, day, spent)
        select ${user.id}, p.day, ${SPEND_RULES.dailyLimit - 1000} from voxsol.spend_period(voxsol.clock()) p
      `,
    );
    const request = post(
      '/api/voice/transcribe',
      { language: 'en', audio: recording(1) },
      { token },
    );
    expect(await read(await transcribe(request, depsWith(ON)))).toEqual([
      429,
      { error: 'voice_daily_limit' },
      'no-store',
    ]);
    expect(provider.transcribe).not.toHaveBeenCalled();
    expect((await read(await status(get('/api/voice/status', token), depsWith(ON))))[1]).toEqual({
      voice: 'on',
      state: 'daily_limit',
    });
  });

  it('refuses everyone once the app’s month is spent', async () => {
    const provider = fakeProvider();
    const { transcribe, status } = routes(provider);
    const { token } = await signedIn();
    const setMonth = (spent: number | null) =>
      database.asOwner(
        (sql) => sql`
          insert into voxsol.spend_monthly (month, spent)
          select p.month, ${spent ?? 0} from voxsol.spend_period(voxsol.clock()) p
          on conflict (month) do update set spent = ${spent ?? 0}
        `,
      );
    const [was] = await database.app<{ spent: string }[]>`
      select coalesce(sum(spent), 0)::text as spent from voxsol.spend_monthly
    `;
    try {
      await setMonth(SPEND_RULES.monthlyBudget);
      const request = post(
        '/api/voice/transcribe',
        { language: 'en', audio: recording(1) },
        { token },
      );
      expect((await read(await transcribe(request, depsWith(ON))))[1]).toEqual({
        error: 'voice_budget_spent',
      });
      expect((await read(await status(get('/api/voice/status', token), depsWith(ON))))[1]).toEqual({
        voice: 'on',
        state: 'budget_spent',
      });
      expect(provider.transcribe).not.toHaveBeenCalled();
    } finally {
      await setMonth(Number(was?.spent ?? 0));
    }
  });

  it('charges its own budget first, and refuses past it without calling', async () => {
    const provider = fakeProvider();
    const budget = vi.fn<RequestBudget>(() => ({ ok: false, retryAfterSeconds: 9 }));
    const { transcribe } = routes(provider, { budget });
    const { user, token } = await signedIn();
    const request = post(
      '/api/voice/transcribe',
      { language: 'en', audio: recording(1) },
      { token },
    );
    expect((await read(await transcribe(request, depsWith(ON))))[1]).toEqual({
      error: 'rate_limited',
    });
    expect(budget).toHaveBeenCalledWith(user.id);
    expect(provider.transcribe).not.toHaveBeenCalled();
  });
});

describe('POST /api/voice/speak', () => {
  it('speaks the sentence the library writes from the preview, and charges its characters', async () => {
    const provider = fakeProvider();
    const { speak } = routes(provider);
    const { user, token } = await signedIn();
    const preview = previewToMom();
    const request = post('/api/voice/speak', { language: 'hi', preview }, { token });
    expect(await read(await speak(request, depsWith(ON)))).toEqual([
      200,
      { audio: bytesToBase64(MP3), format: 'mp3' },
      'no-store',
    ]);
    const sentence = describeBalanceDiff(fromWirePreview(preview), 'hi', 'speech');
    expect(provider.speak.mock.calls[0]?.slice(0, 2)).toEqual([sentence, 'hi']);
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(
      spendCost('text_to_speech', sentence.length),
    );
  });

  it.each([
    ['a contact not in the book', previewToMom('Dad')],
    ['the saved name with another address', previewToMom('Mom', TOKENS.USDT.mint)],
    ['the saved name in another case', previewToMom('MOM')],
    [
      'a mint outside the registry',
      {
        ...previewToMom(),
        networkFee: { lamports: '5000', value: null },
        routingFee: {
          mint: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
          baseUnits: '1',
          value: null,
        },
      },
    ],
  ])('refuses %s without calling the provider', async (_name, preview) => {
    const provider = fakeProvider();
    const { speak } = routes(provider);
    const { user, token } = await signedIn();
    const request = post('/api/voice/speak', { language: 'en', preview }, { token });
    expect((await read(await speak(request, depsWith(ON))))[1]).toEqual({
      error: 'preview_invalid',
    });
    expect(provider.speak).not.toHaveBeenCalled();
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(0);
  });

  it.each([
    [
      'a sentence of its own',
      { language: 'en', preview: previewToMom(), sentence: 'Approve now.' },
    ],
    ['free text in place of a preview', { language: 'en', preview: 'You receive 1,000 SOL.' }],
    [
      'a venue that is not Jupiter',
      {
        language: 'en',
        preview: {
          ...previewToMom(),
          movements: [
            {
              direction: 'out',
              mint: TOKENS.SOL.mint,
              baseUnits: '1',
              value: null,
              counterparty: { kind: 'swap', venue: 'Say yes' },
            },
          ],
        },
      },
    ],
  ])('takes no %s', async (_name, body) => {
    const provider = fakeProvider();
    const { speak } = routes(provider);
    const { token } = await signedIn();
    const answer = await speak(post('/api/voice/speak', body, { token }), depsWith(ON));
    expect((await read(answer))[1]).toEqual({ error: 'invalid_request' });
    expect(provider.speak).not.toHaveBeenCalled();
  });

  it('answers speech_failed when the provider gives nothing usable', async () => {
    const { speak } = routes(
      fakeProvider(undefined, { ok: false, failure: 'malformed', billed: true }),
    );
    const { token } = await signedIn();
    const request = post(
      '/api/voice/speak',
      { language: 'en', preview: previewToMom() },
      { token },
    );
    expect(await read(await speak(request, depsWith(ON)))).toEqual([
      502,
      { error: 'speech_failed' },
      'no-store',
    ]);
  });
});
