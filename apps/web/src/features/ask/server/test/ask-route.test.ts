import { readSpendStanding, spendCost, SPEND_RULES } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_KEY, userWithMom } from '@/features/voice/server/test/fixtures';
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
import {
  createAskModel,
  readModelAnswer,
  reservedTokens,
  SARVAM_CHAT_URL,
  type AskModel,
} from '../ask-model';
import { ASK_PROMPT, ASK_TOOLS } from '../ask-prompt';
import { askRoute, otherAskMethod } from '../ask-route';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const ON = { ...ENV, ASK_MODEL_ENABLED: '1', SARVAM_API_KEY: TEST_KEY };
const PATH = '/api/ask/read';
const FREE = 'shoot mom half a dollar of usdc';
const NOT_FOUND = [404, { error: 'not_found' }, 'no-store'];
const open: RequestBudget = () => ({ ok: true });
const HALF = {
  type: 'send',
  contact: 'mom',
  token: 'USDC',
  amount: { value: '0.5', unit: 'usd' },
};

function answering(intent: unknown, tokens = 2_000) {
  return {
    read: vi.fn<AskModel['read']>(() => Promise.resolve({ ok: true, value: { intent, tokens } })),
  };
}

function depsWith(env: Readonly<Record<string, string>>) {
  return { ...routeDeps(privy, database.app).deps, env };
}

async function ask(text: string, model: AskModel, env: Readonly<Record<string, string>> = ON) {
  const { privyUserId, user } = await userWithMom(database.app);
  const token = await privy.tokenFor(privyUserId);
  const route = askRoute({ modelFor: () => model, budget: open });
  const answer = await read(await route(post(PATH, { text }, { token }), depsWith(env)));
  const { daySpent } = await readSpendStanding(database.app, user.id);
  return { answer, daySpent };
}

describe('the switch', () => {
  it.each([
    ['unset', { ...ENV, SARVAM_API_KEY: TEST_KEY }],
    ['"true"', { ...ON, ASK_MODEL_ENABLED: 'true' }],
    ['on without a key', { ...ENV, ASK_MODEL_ENABLED: '1' }],
    ['on, with the app pause set', { ...ON, AI_PAUSED: '1' }],
    ['off while voice is on', { ...ENV, VOICE_ENABLED: '1', SARVAM_API_KEY: TEST_KEY }],
  ])('answers 404 and calls nothing when it is %s', async (_name, env) => {
    const model = answering(HALF);
    expect((await ask(FREE, model, env)).answer).toEqual(NOT_FOUND);
    expect(await read(otherAskMethod(env))).toEqual(NOT_FOUND);
    expect(model.read).not.toHaveBeenCalled();
  });

  it('asks for a token, and answers any other method 405', async () => {
    const route = askRoute({ modelFor: () => answering(HALF), budget: open });
    expect((await read(await route(post(PATH, { text: FREE }), depsWith(ON))))[0]).toBe(401);
    expect((await read(otherAskMethod(ON)))[0]).toBe(405);
  });
});

describe('what reaches the model', () => {
  it('is nothing the rules can read or refuse, and costs nothing then', async () => {
    const model = answering(HALF);
    const cases = [
      ['send 2 USDC to Mom', { type: 'send' }],
      ['send Mom some money', { type: 'unknown', reason: 'needs_amount' }],
      [
        'shoot half a dollar to 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
        { type: 'unknown', reason: 'unsupported_action' },
      ],
    ] as const;
    for (const [text, reading] of cases) {
      const { answer, daySpent } = await ask(text, model);
      expect(answer[1], text).toMatchObject({ reading });
      expect(daySpent).toBe(0);
    }
    expect(model.read).not.toHaveBeenCalled();
  });

  it('is settled to the tokens it used, not all it reserved', async () => {
    const { answer, daySpent } = await ask(FREE, answering(HALF, 2_000));
    expect(answer).toEqual([200, { reading: HALF }, 'no-store']);
    expect(daySpent).toBe(spendCost('language_model', 2_000));
    expect((await ask(FREE, answering(HALF, 9_999_999))).daySpent).toBe(
      spendCost('language_model', reservedTokens(FREE)),
    );
  });

  it('never holds the user’s contacts, only the words and fixed text', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({})));
    const model = createAskModel({ sarvamKey: TEST_KEY }, fetchImpl);
    await ask('what am I worth right now', model);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(SARVAM_CHAT_URL);
    const sent = typeof init?.body === 'string' ? init.body : '{}';
    const body = JSON.parse(sent) as { messages: unknown; tools: unknown };
    expect(body.messages).toEqual([
      { role: 'system', content: ASK_PROMPT },
      { role: 'user', content: 'what am I worth right now' },
    ]);
    expect(body.tools).toEqual(ASK_TOOLS);
  });
});

describe('what comes back', () => {
  it.each([
    ['a person who is not saved', { ...HALF, contact: 'Dad' }, 'unknown_contact'],
    ['a token the beta does not have', { ...HALF, token: 'BONK' }, 'not_understood'],
    ['an intent with an extra field', { ...HALF, address: 'x' }, 'not_understood'],
    ['no tool call, or two', null, 'not_understood'],
  ])('refuses %s', async (_name, intent, reason) => {
    const { answer } = await ask(FREE, answering(intent));
    expect(answer[1]).toEqual({ reading: { type: 'unknown', reason } });
  });

  it('says so when the model fails, and keeps the charge only if it may be billed', async () => {
    const failing = (billed: boolean): AskModel => ({
      read: () => Promise.resolve({ ok: false, failure: 'upstream', billed }),
    });
    const kept = await ask(FREE, failing(true));
    expect(kept.answer[1]).toEqual({ error: 'ask_failed' });
    expect(kept.daySpent).toBe(spendCost('language_model', reservedTokens(FREE)));
    expect((await ask(FREE, failing(false))).daySpent).toBe(0);
  });

  it('reads one tool call and its tokens, and nothing else', () => {
    const call = { function: { name: 'send', arguments: JSON.stringify(HALF) } };
    const chat = (tool_calls: unknown) =>
      JSON.stringify({ choices: [{ message: { tool_calls } }], usage: { total_tokens: 7 } });
    expect(readModelAnswer(chat([call]))).toEqual({ intent: HALF, tokens: 7 });
    expect(readModelAnswer(chat([call, call]))).toEqual({ intent: null, tokens: 7 });
    expect(readModelAnswer(chat(null))).toEqual({ intent: null, tokens: 7 });
    expect(readModelAnswer('{}')).toBeNull();
    expect(readModelAnswer('not json')).toBeNull();
  });

  it('never reserves past the guard’s cap, however long the words', () => {
    expect(reservedTokens('म'.repeat(500))).toBeLessThanOrEqual(SPEND_RULES.llmMaxTokens);
  });
});
