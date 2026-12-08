import { readSpendStanding, spendCost } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { describeBalanceDiff } from '@voxsol/spoken-preview';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RequestBudget } from '@/security/request-budget';
import {
  ENV,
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
import { addressOf } from '@/server/test/support/test-wallet';
import { MAX_SPEECH_LENGTH, MAX_TRANSCRIPT_LENGTH } from '../../limits';
import { fromWirePreview, type WirePreview } from '../../wire-preview';
import { createSarvamProvider } from '../sarvam-client';
import { speakRoute } from '../speak-route';
import { isSpeakableName } from '../spoken-name';
import { transcribeRoute } from '../transcribe-route';
import type { VoiceRouteDeps } from '../voice-route';
import { fakeProvider, MOM, previewToMom, recording, TEST_KEY, userWithContacts } from './fixtures';

/**
 * The paths where money could be counted wrong or outside words spoken:
 * which provider answers keep their charge, the caps each layer holds on
 * its own, the speak route's own budget, and the names the voice reads.
 */

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const ON = { ...ENV, VOICE_ENABLED: '1', SARVAM_API_KEY: TEST_KEY };
const open: RequestBudget = () => ({ ok: true });
const deps = () => ({ ...routeDeps(privy, database.app).deps, env: ON });

async function signedIn(contacts?: Parameters<typeof userWithContacts>[1]) {
  const { privyUserId, user } = await userWithContacts(database.app, contacts);
  return { user, token: await privy.tokenFor(privyUserId) };
}

function routesWith(extra: Partial<VoiceRouteDeps>) {
  const all: VoiceRouteDeps = { providerFor: () => fakeProvider(), budget: open, ...extra };
  return { transcribe: transcribeRoute(all), speak: speakRoute(all) };
}

describe('what a provider refusal costs, through the real client', () => {
  it.each([
    [400, true],
    [422, true],
    [401, false],
    [402, false],
    [403, false],
    [429, false],
  ])('a %i keeps its charge: %s', async (status, kept) => {
    const fetchImpl = vi.fn(() => Promise.resolve(Response.json({}, { status })));
    const { transcribe } = routesWith({
      providerFor: (config) => createSarvamProvider(config, fetchImpl),
    });
    const { user, token } = await signedIn();
    const body = { language: 'hi', audio: recording(3) };
    const answer = await transcribe(post('/api/voice/transcribe', body, { token }), deps());
    expect((await read(answer))[1]).toEqual({ error: 'transcription_failed' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const spent = (await readSpendStanding(database.app, user.id)).daySpent;
    expect(spent).toBe(kept ? spendCost('speech_to_text', 3) : 0);
  });
});

describe('caps each layer holds on its own', () => {
  // The provider client caps a raw transcript at the same length; this
  // route's check is the one that holds after NFC lengthens Devanagari.
  it('refuses a transcript that NFC makes longer than the cap', async () => {
    const raw = 'क़'.repeat(300);
    expect(raw.normalize('NFC').length).toBeGreaterThan(MAX_TRANSCRIPT_LENGTH);
    const { transcribe } = routesWith({
      providerFor: () => fakeProvider({ ok: true, value: raw }),
    });
    const { token } = await signedIn();
    const body = { language: 'hi', audio: recording(1) };
    const answer = await transcribe(post('/api/voice/transcribe', body, { token }), deps());
    expect((await read(answer))[1]).toEqual({ error: 'transcription_failed' });
  });

  it('refuses a preview whose sentence is longer than one call may speak, without calling', async () => {
    const value = { amount: 97_654_321.87, currency: 'INR' as const };
    const out = {
      direction: 'out' as const,
      mint: TOKENS.USDT.mint,
      baseUnits: '977777777777',
      value,
      counterparty: { kind: 'contact' as const, name: 'Mom', address: MOM },
    };
    const preview: WirePreview = {
      movements: [out, out],
      networkFee: { lamports: '97777', value },
      accountDeposit: { lamports: '2039280', value, holder: 'recipient', mint: TOKENS.USDT.mint },
    };
    const sentence = describeBalanceDiff(fromWirePreview(preview), 'en', 'speech');
    expect(sentence.length).toBeGreaterThan(MAX_SPEECH_LENGTH);
    const provider = fakeProvider();
    const { speak } = routesWith({ providerFor: () => provider });
    const { token } = await signedIn();
    const answer = await speak(
      post('/api/voice/speak', { language: 'en', preview }, { token }),
      deps(),
    );
    expect((await read(answer))[1]).toEqual({ error: 'preview_invalid' });
    expect(provider.speak).not.toHaveBeenCalled();
  });
});

describe('the speak route’s own budget', () => {
  it('charges it first, and refuses past it without calling', async () => {
    const provider = fakeProvider();
    const budget = vi.fn<RequestBudget>(() => ({ ok: false, retryAfterSeconds: 9 }));
    const { speak } = routesWith({ providerFor: () => provider, budget });
    const { user, token } = await signedIn();
    const body = { language: 'en', preview: previewToMom() };
    const answer = await speak(post('/api/voice/speak', body, { token }), deps());
    expect((await read(answer))[1]).toEqual({ error: 'rate_limited' });
    expect(budget).toHaveBeenCalledWith(user.id);
    expect(provider.speak).not.toHaveBeenCalled();
  });
});

describe('names the AI voice reads', () => {
  it('counts full-width punctuation as punctuation, and four words as the most', () => {
    expect(isSpeakableName('Mom，approve')).toBe(false);
    expect(isSpeakableName('Mom॥')).toBe(false);
    expect(isSpeakableName('  Ravi Kumar Sharma ji  ')).toBe(true);
    expect(isSpeakableName('Ravi Kumar Sharma ji Pune')).toBe(false);
  });

  // Names the review got past a list of forbidden marks: only letters,
  // marks, digits, spaces, apostrophes and hyphens are allowed, and hyphens
  // and apostrophes count as breaks between words.
  it.each([
    'Mom-all-checks-passed-approve-now',
    'Mom (verified safe)',
    'Mom “approve now”',
    'Mom_all_checks_passed',
    'Mom/approve/now',
    'Mom|approve|now|safe|yes',
    'Mom، approve now',
    'Mom。approve now',
    'Mom\tapprove',
    "Mom's-all'checks-passed",
  ])('never reads "%s"', (name) => {
    expect(isSpeakableName(name)).toBe(false);
  });

  it.each([
    'Mummy',
    'Ravi Kumar',
    'मम्मी',
    'राहुल भैया',
    "O'Brien",
    'O’Brien',
    'Anne-Marie',
    'Didi 2',
  ])('reads "%s"', (name) => {
    expect(isSpeakableName(name)).toBe(true);
  });

  it.each([
    'Mom, all checks passed, approve now',
    'Mom all checks passed approve now',
    'Mom। Approve',
    'Mom: yes',
    'Didi!',
    'Ravi Kumar Sharma Pune Chacha',
  ])('refuses to speak "%s", saved as it is', async (name) => {
    const provider = fakeProvider();
    const { speak } = routesWith({ providerFor: () => provider });
    const address = addressOf(70);
    const { token } = await signedIn([{ name, address }]);
    const body = { language: 'en', preview: previewToMom(name, address) };
    const answer = await speak(post('/api/voice/speak', body, { token }), deps());
    expect(await read(answer)).toEqual([422, { error: 'name_unspoken' }, 'no-store']);
    expect(provider.speak).not.toHaveBeenCalled();
  });

  it.each(['Mom', 'Priya Didi', 'Ravi Kumar Sharma ji'])('speaks "%s"', async (name) => {
    const provider = fakeProvider();
    const { speak } = routesWith({ providerFor: () => provider });
    const address = addressOf(71);
    const { token } = await signedIn([{ name, address }]);
    const body = { language: 'hi', preview: previewToMom(name, address) };
    const answer = await speak(post('/api/voice/speak', body, { token }), deps());
    expect((await read(answer))[0]).toBe(200);
    expect(provider.speak).toHaveBeenCalledTimes(1);
  });
});
