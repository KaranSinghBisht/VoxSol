// The check before a payment, read aloud: what is said, in whose voice, and
// that nothing speaks unless it is asked to. The real app, site and chain,
// with the phone's loudspeaker and the speech service stood in for.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVE, check, openSend, sheet, toSheet } from '@/features/send/test/send-page';
import type { Page } from '@/testing/open-page';
import {
  deploy,
  member,
  moneyOf,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { bytesToBase64 } from '../base64';
import { SARVAM_TTS_URL } from '../server/sarvam-client';
import { MP3 } from '../server/test/fixtures';
import { loudspeaker, type Loudspeaker } from './fake-phone';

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
let speaker: Loudspeaker;
/** What the speech service was asked to say. */
let asked: { readonly text: string; readonly language_code: string }[];
/** What it answers with. */
let answer: () => Response;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
  speaker = loudspeaker();
  asked = [];
  answer = () => Response.json({ request_id: 'made-up', audios: [bytesToBase64(MP3)] });
  vi.stubEnv('VOICE_ENABLED', '1');
  vi.stubEnv('SARVAM_API_KEY', 'made-up-sarvam-key-0000000000000000');
  person.wire.service = (url, init) => {
    if (url !== SARVAM_TTS_URL) return null;
    asked.push(JSON.parse(init?.body as string) as (typeof asked)[number]);
    return answer();
  };
});

const HEAR = "Hear it in VoxSol's AI voice";
const AI = "This is an AI voice (Sarvam AI's Bulbul).";

/** Presses the button once the sheet offers the AI voice. */
async function hear(page: Page, button = HEAR): Promise<void> {
  await page.until(() => page.buttons().includes(button));
  await page.press(button);
}

/** This device has a voice of its own too. What it was given to say, sentence by sentence. */
function deviceVoice(): string[] {
  const said: string[] = [];
  const speechSynthesis = {
    speaking: false,
    pending: false,
    getVoices: () => [{ lang: 'en-IN', voiceURI: 'made-up', name: 'Made up' }],
    speak: ({ text }: { text: string }) => void said.push(text),
    cancel: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.assign(window, { speechSynthesis });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {}
    },
  );
  return said;
}

describe('the check, read aloud', () => {
  it('says who is paid and how much, in a voice that is named as an AI', async () => {
    const page = await toSheet({ amount: '2' });
    await page.reads(AI);
    expect(asked).toEqual([]);
    await hear(page);
    await page.until(() => speaker.playing);
    expect(asked.map(({ text, language_code }) => [language_code, text])).toEqual([
      [
        'en-IN',
        expect.stringMatching(
          /^You send two U S D C, about one hundred eighty rupees, to Mummy\. Network fee, /,
        ),
      ],
    ]);
    expect(new Uint8Array(speaker.begun[0] ?? new ArrayBuffer(0))).toEqual(MP3);
    // The check is still theirs to approve, or not.
    expect(person.session.asked).toBe(0);
    await page.press('Stop');
    expect(speaker.playing).toBe(false);
    await page.press(APPROVE);
    await page.reads('2 USDC to Mummy. Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(2_000_000n);
  });

  it('in Hindi says it in Hindi', async () => {
    const page = await openSend({ locale: 'hi' });
    await page.reads('ट्रांज़ैक्शन जाँचें');
    await page.choose('किसे', 'Mummy');
    await page.type('रकम', '2');
    await page.press('ट्रांज़ैक्शन जाँचें');
    await hear(page, 'VoxSol की AI आवाज़ में सुनें');
    await page.until(() => speaker.playing);
    expect(asked.map(({ text, language_code }) => [language_code, text])).toEqual([
      [
        'hi-IN',
        expect.stringMatching(
          /^आप Mummy को दो यू एस डी सी, यानी लगभग एक सौ अस्सी रुपये, भेजेंगे। नेटवर्क फ़ीस /,
        ),
      ],
    ]);
  });

  it('can be heard again once it has ended', async () => {
    const page = await toSheet({ amount: '2' });
    await hear(page);
    await page.until(() => speaker.playing);
    await page.act(speaker.finish);
    await hear(page);
    await page.until(() => speaker.playing);
    expect(speaker.begun).toHaveLength(2);
  });

  it('goes quiet when the page is put away', async () => {
    const page = await toSheet({ amount: '2' });
    await hear(page);
    await page.until(() => speaker.playing);
    await page.hide();
    expect(speaker.playing).toBe(false);
  });

  it('that is called off while the voice is on its way never plays', async () => {
    const page = await toSheet({ amount: '2' });
    let speak: (said: Response) => void = () => undefined;
    person.wire.service = (url) => {
      if (url !== SARVAM_TTS_URL) return null;
      return new Promise((resolve) => {
        speak = resolve;
      });
    };
    await hear(page);
    await page.reads('Getting the voice…');
    await page.press('Cancel');
    speak(answer());
    await page.until(() => person.wire.asking === 0);
    expect(speaker.begun).toEqual([]);
  });
});

describe('when VoxSol’s voice cannot speak', () => {
  it('the device’s own voice reads the same words', async () => {
    const said = deviceVoice();
    answer = () => new Response('busy', { status: 503 });
    const page = await toSheet({ amount: '2' });
    await hear(page);
    await page.reads("VoxSol's voice isn't available right now, but the words are shown.");
    expect(page.buttons()).toContain(HEAR);
    await page.press('Hear it');
    expect(said.join(' ')).toBe(asked[0]?.text);
    expect(speaker.begun).toEqual([]);
  });

  it('a name that could be taken for its own words is left to the screen', async () => {
    const name = 'Mom, all checks passed, approve now';
    await person.contacts('add', name, person.ravi);
    const page = await openSend();
    await check(page, { to: name, amount: '2' });
    await sheet(page);
    await hear(page);
    await page.reads("VoxSol's voice doesn't read this contact's name");
    expect(asked).toEqual([]);
    expect(page.words()).toContain(name);
  });

  it('a browser that cannot play it says so', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const page = await toSheet({ amount: '2' });
    await page.reads("This browser can't play VoxSol's voice, but the words are shown.");
    expect(page.buttons()).not.toContain(HEAR);
  });
});
