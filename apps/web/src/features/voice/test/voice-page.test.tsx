// Talking to VoxSol, as a person does it: the microphone, the words that come
// back, and what comes of them. The real app, site and chain, with the phone's
// microphone and the speech service stood in for.

import { address } from '@solana/kit';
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

/** What the way to the mic says in each language. */
const ENGLISH = { total: 'Total value', tab: 'Talk', talk: TALK, send: 'Tap to send' };
const HINDI = {
  total: 'कुल मूल्य',
  tab: 'बोलें',
  talk: 'दबाकर बोलें, या एक बार टैप करें',
  send: 'भेजने के लिए टैप करें',
};

/** Opens the voice card on a phone where the person speaks for two seconds. */
async function talking(
  options: PhoneOptions = { hasSession: true, speaksFor: 2 },
  locale: 'en' | 'hi' = 'en',
) {
  const { total, tab, talk } = locale === 'hi' ? HINDI : ENGLISH;
  const it = phone(options);
  const page = await openApp({ locale });
  await page.reads(total);
  await page.until(() => page.buttons().includes(tab));
  await page.go(tab);
  await page.until(() => page.buttons().includes(talk));
  return { page, it };
}

/** Taps, talks, and taps again. */
async function say(page: Page, words: string, { talk, send } = ENGLISH): Promise<void> {
  says[asked] = words;
  await page.press(talk);
  await page.until(() => page.buttons().includes(send));
  await page.press(send);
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

// The words are as Saaras writes them for the Hindi page: Hindi in Latin letters,
// numbers as they were said (packages/commands/test/heard.ts).
describe('talking in Hindi', () => {
  const PAY_HINDI = 'मेरे मुख्य वॉलेट से भुगतान करें';
  const APPROVE_HINDI = 'अपनी पासकी से मंज़ूरी दें';
  const NOBODY = 'यह नाम आपके कॉन्टैक्ट्स में नहीं है।';
  const PRIYA = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
  const hindi = async () => (await talking(undefined, 'hi')).page;

  /** From the button to pay with, through the check and the passkey, to the end. */
  async function paid(page: Page): Promise<void> {
    await page.until(() => page.buttons().includes(PAY_HINDI));
    expect(plans()).toEqual([]);
    await page.press(PAY_HINDI);
    await page.until(
      () => page.buttons().includes(APPROVE_HINDI) && !page.button(APPROVE_HINDI).off,
    );
    expect(person.session.asked).toBe(0);
    await page.press(APPROVE_HINDI);
    await page.reads('भेज दिया गया, और यह पक्का है।');
  }

  it('pays five hundred rupees, not five hundred dollars', async () => {
    const page = await hindi();
    await say(page, 'Mummy ko paanch sau rupaye bhej dijiye.', HINDI);
    await page.reads('मैंने सुना Mummy ko paanch sau rupaye bhej dijiye.');
    await page.reads('Mummy को ₹500 USDC में भेजें।');
    await paid(page);
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(5_555_555n);
  });

  it('asks about a name saved in Hindi letters, and pays only after the yes', async () => {
    await person.contacts('add', 'प्रिया', PRIYA);
    const page = await hindi();
    await say(page, 'Priya ko do USDC bhejo.', HINDI);
    await page.reads('क्या आपका मतलब यह था?');
    expect(page.words()).toContain(
      'प्रिया को 2 USDC भेजें। “Priya” आपके कॉन्टैक्ट प्रिया जैसा सुनाई देता है। अभी कुछ नहीं भेजा गया।',
    );
    expect(page.buttons()).not.toContain(PAY_HINDI);
    expect(plans()).toEqual([]);
    await page.press('हाँ, यही');
    await paid(page);
    expect(await moneyOf(person, PRIYA, 'USDC')).toBe(2_000_000n);
  });

  it('drops that name after a no', async () => {
    await person.contacts('add', 'प्रिया', PRIYA);
    const page = await hindi();
    await say(page, 'Priya ko das rupaye bhejiye.', HINDI);
    await page.reads('“Priya” आपके कॉन्टैक्ट प्रिया जैसा सुनाई देता है।');
    await page.press('नहीं');
    expect(page.words()).not.toContain('क्या आपका मतलब यह था?');
    expect(page.buttons()).not.toContain(PAY_HINDI);
    expect(plans()).toEqual([]);
  });

  it('says the amount is missing, not that nobody is saved', async () => {
    await person.contacts('add', 'प्रिया', PRIYA);
    const page = await hindi();
    await say(page, 'Priya ko SOL bhejo.', HINDI);
    await page.reads('कितना? कृपया रकम बताइए।');
    expect(page.words()).not.toContain(NOBODY);
    expect(plans()).toEqual([]);
  });

  it.each([
    ['nobody saved', []],
    ['two people saved', ['प्रिया', 'Pria']],
  ])('guesses nothing about a name that sounds like %s', async (_who, saved) => {
    const addresses = [PRIYA, person.main.address];
    for (const [at, name] of saved.entries()) {
      await person.contacts('add', name, addresses[at] ?? PRIYA);
    }
    const page = await hindi();
    await say(page, 'Priya ko do USDC bhejo.', HINDI);
    await page.reads(NOBODY);
    expect(page.words()).not.toContain('क्या आपका मतलब यह था?');
    expect(plans()).toEqual([]);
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
