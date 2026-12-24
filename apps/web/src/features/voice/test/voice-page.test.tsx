// Talking to VoxSol, as a person does it: the microphone, the words that come
// back, and what comes of them. The real app, site and chain, with the phone's
// microphone and the speech service stood in for.

import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { APPROVE, sheet } from '@/features/send/test/send-page';
import type { Page } from '@/testing/open-page';
import {
  deploy,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { MAX_RECORDING_SECONDS } from '../limits';
import { SARVAM_STT_URL } from '../server/sarvam-client';
import { phone, type PhoneOptions } from './fake-phone';

const held = vi.hoisted((): HeldApp => ({ privy: null, db: null }));
vi.mock('@privy-io/react-auth', async () =>
  (await import('@/testing/privy-session')).privyReact(held),
);
vi.mock('@privy-io/react-auth/solana', async () =>
  (await import('@/testing/privy-session')).privySolana(held),
);
vi.mock('@privy-io/react-auth/ui', () => ({ useUpdateEmail: () => ({}) }));
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () => held.db,
}));
vi.mock('@voxsol/solana/jupiter', async (actual) =>
  (await import('@/testing/on-server')).onServer(await actual()),
);

let deployment: Deployment;
let person: Member;
/** What the speech service hears each time, and how often it was asked. */
let says: string[];
let asked: number;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
  says = [];
  asked = 0;
  vi.stubEnv('VOICE_ENABLED', '1');
  vi.stubEnv('SARVAM_API_KEY', 'made-up-sarvam-key-0000000000000000');
  person.wire.service = (url) => {
    if (url !== SARVAM_STT_URL) return null;
    const transcript = says[asked] ?? '';
    asked += 1;
    return Response.json({ request_id: 'made-up', transcript, language_code: 'en-IN' });
  };
});

const TALK = 'Hold to talk, or tap';
const PAY = 'Pay from my main wallet';
const plans = () => person.wire.asked.filter((each) => each === 'POST /api/sends');

/** Opens the voice card on a phone where the person speaks for two seconds. */
async function talking(options: PhoneOptions = { hasSession: true, speaksFor: 2 }) {
  const it = phone(options);
  const page = await openApp();
  await page.reads('Total value');
  await page.until(() => page.buttons().includes('Talk'));
  await page.go('Talk');
  await page.until(() => page.buttons().includes(TALK));
  return { page, it };
}

/** Taps, talks, and taps again. */
async function say(page: Page, words: string): Promise<void> {
  says[asked] = words;
  await page.press(TALK);
  await page.until(() => page.buttons().includes('Tap to send'));
  await page.press('Tap to send');
}

describe('the screen', () => {
  const SARVAM = 'Your recording is sent to Sarvam AI';

  it('starts with the mic, and says before the first press where a recording goes', async () => {
    const { page } = await talking();
    const words = page.words();
    const order = [TALK, 'Say what you want in English, Hindi or Hinglish.', SARVAM];
    const places = order.map((each) => words.indexOf(each));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(asked).toBe(0);
  });

  it('answers right under the mic, above everything else there is to read', async () => {
    const { page } = await talking();
    await say(page, 'price of sol');
    await page.reads('The price of SOL. ₹13,500.00');
    const words = page.words();
    expect(words).toContain(`${TALK} I heard price of sol`);
    expect(words.indexOf('₹13,500.00')).toBeLessThan(words.indexOf(SARVAM));
  });
});

describe('talking', () => {
  it('pays whoever was named, after the same check and passkey as typing', async () => {
    const { page } = await talking();
    await say(page, 'Send 2 USDC to Mummy.');
    await page.reads('I heard Send 2 USDC to Mummy.');
    await page.until(() => page.buttons().includes(PAY));
    expect(plans()).toEqual([]);
    expect(person.session.asked).toBe(0);
    await page.press(PAY);
    await sheet(page);
    expect(page.words()).toContain(person.mummy);
    expect(person.session.asked).toBe(0);
    await page.press(APPROVE);
    await page.reads('2 USDC to Mummy. Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(2_000_000n);
  });

  it('works again and again on an iPhone, which wants its audio handed back each time', async () => {
    const { page, it } = await talking();
    await say(page, 'price of sol');
    await page.reads('I heard price of sol');
    await page.reads('The price of SOL. ₹13,500.00');
    await say(page, 'how much usdc do I have');
    await page.reads('I heard how much usdc do I have');
    await page.reads('100 USDC');
    await say(page, 'swap 15 usdc to usdt');
    await page.reads('I heard swap 15 usdc to usdt');
    await page.until(() => page.buttons().includes('Swap from my main wallet'));
    expect(it.askedWith).toEqual(['auto', 'auto', 'auto']);
    expect(it.tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true);
    expect(asked).toBe(3);
    expect(person.session.asked).toBe(0);
  });

  it('starts and sends with a key too, for someone who has no use of a pointer', async () => {
    const { page } = await talking();
    says[0] = 'price of sol';
    await page.focus(TALK);
    await page.key('a');
    expect(page.buttons()).toContain(TALK);
    await page.key('Enter');
    await page.until(() => page.buttons().includes('Tap to send'));
    await page.key(' ');
    await page.reads('I heard price of sol');
    expect(asked).toBe(1);
  });

  it('counts the seconds, and sends by itself at the longest a recording may be', async () => {
    const { page } = await talking();
    says[0] = 'price of sol';
    const toFake = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] as const;
    vi.useFakeTimers({ toFake: [...toFake] });
    onTestFinished(() => void vi.useRealTimers());
    await page.press(TALK);
    await page.reads('Listening… 0 s of 15 s');
    await page.act(() => vi.advanceTimersByTime(3_000));
    expect(page.words()).toContain('Listening… 3 s of 15 s');
    expect(asked).toBe(0);
    await page.act(() => vi.advanceTimersByTime(MAX_RECORDING_SECONDS * 1_000));
    await page.reads('I heard price of sol');
    expect(asked).toBe(1);
  });

  it('never shows or uses an address that was said', async () => {
    const { page } = await talking();
    await say(page, `send 2 usdc to ${person.mummy}`);
    await page.reads("What I heard had something like an address in it, so it isn't shown.");
    expect(page.words()).not.toContain('send 2 usdc to');
    expect(page.buttons()).not.toContain(PAY);
    expect(plans()).toEqual([]);
  });

  it('asks nothing of a name it does not know', async () => {
    const { page } = await talking();
    await say(page, 'send 2 usdc to Rahul');
    await page.reads("That name isn't in your contacts.");
    expect(page.buttons()).not.toContain(PAY);
    expect(plans()).toEqual([]);
  });

  it('that is cancelled is never sent anywhere', async () => {
    const { page, it } = await talking();
    await page.press(TALK);
    await page.until(() => page.buttons().includes('Tap to send'));
    await page.press('Cancel');
    await page.until(() => page.buttons().includes(TALK));
    expect(it.tracks[0]?.stop).toHaveBeenCalledTimes(1);
    expect(person.wire.asked).not.toContain('POST /api/voice/transcribe');
    await say(page, 'price of sol');
    await page.reads('I heard price of sol');
  });

  it('for less than a word is told to speak longer, and costs nothing', async () => {
    const { page } = await talking({ hasSession: true, speaksFor: 0.2 });
    await say(page, 'price of sol');
    await page.reads('That was too short to hear. Hold the button while you speak.');
    expect(asked).toBe(0);
  });

  it('with the microphone refused says where to allow it', async () => {
    const { page } = await talking({ hasSession: true, refuses: 'NotAllowedError' });
    await page.press(TALK);
    await page.reads("VoxSol can't use the microphone. Allow it in your browser's site settings");
  });

  it('while the speech service is down says so, and typing still works', async () => {
    const { page } = await talking();
    person.wire.service = (url) =>
      url === SARVAM_STT_URL ? new Response('busy', { status: 503 }) : null;
    await say(page, 'price of sol');
    await page.reads("That couldn't be turned into text. Please try again, or type it in Send.");
    expect(page.buttons()).toContain(TALK);
  });
});

describe('voice that is off', () => {
  it('is not offered at all', async () => {
    vi.stubEnv('VOICE_ENABLED', '0');
    phone({ hasSession: true, speaksFor: 2 });
    const page = await openApp();
    await page.reads('Total value');
    await page.until(() => person.wire.asking === 0);
    expect(person.wire.asked).toContain('GET /api/voice/status');
    expect(page.buttons()).not.toContain('Talk');
  });
});
