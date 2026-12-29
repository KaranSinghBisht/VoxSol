// The landing page where its 3D phone is not drawn: before any script has
// run, in a browser without WebGL, and to a screen reader, which the phone
// tells nothing. Nothing the page has to say may be only on the phone.

import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { newDevice } from '@/features/allowance/test/browser-world';
import { describeSample } from '@/features/hear-example/sample-preview';
import { phoneScreenWords } from '@/features/home/screen-words';
import type { PageElement } from '@/testing/page-dom';
import { renderScreen, wordsOf, type TestLocale } from '@/testing/render-screen';
import { drawnOnServer, openServedPage, type HeldVisit } from '@/testing/served-page';
import LandingPage from '../[locale]/page';

const visitor = vi.hoisted((): HeldVisit => ({ visit: {} }));
vi.mock('next/headers', async () => (await import('@/testing/served-page')).nextHeaders(visitor));
vi.mock('next/root-params', async () =>
  (await import('@/testing/served-page')).nextRootParams(visitor),
);

beforeEach(() => {
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  newDevice();
});

const LANGUAGES = ['en', 'hi'] as const satisfies readonly TestLocale[];
const CATALOGS = { en, hi } as const;

const INDIA = { en: 'India', hi: 'भारत' } as const;

/** What the page is for, whoever reads it and whatever their browser can draw. */
function needed(locale: TestLocale): string[] {
  const { Header, Home, Landing, HearExample, Footer } = CATALOGS[locale];
  const example = describeSample(locale);
  return [
    ...Home.tagline.split(/(?<=[.।])\s+/u),
    ...[Header.openWallet, HearExample.command, example.text, example.speech],
    ...[Landing.step1Title, Landing.step1, Landing.step2Title, Landing.step2],
    ...[Landing.step3Title, Landing.step3, Landing.safe1Title, Landing.safe1],
    ...[Landing.safe2Title, Landing.safe2, Landing.safe3Title, Landing.safe3],
    ...[Landing.flagText, INDIA[locale], Footer.terms, Footer.privacy, Footer.disclaimer],
  ];
}

const linksNeeded = (locale: TestLocale) => [
  ...['#how', '#example', '#safe', `/${locale}/wallet`],
  ...['terms', 'privacy', 'disclaimer'].map((name) => `/${locale}/${name}`),
];

const missing = (words: string, pieces: readonly string[]) =>
  pieces.filter((piece) => !words.includes(piece));

/** The page as it arrives, before any script has run. */
async function markup(locale: TestLocale): Promise<string> {
  visitor.visit = { locale };
  const page = await drawnOnServer(await LandingPage());
  return renderScreen(
    <PathnameContext.Provider value={`/${locale}`}>{page}</PathnameContext.Provider>,
    locale,
  );
}

const open = (locale: TestLocale) => openServedPage(visitor, LandingPage, { locale });
const drawn = (fits: (element: PageElement) => boolean): PageElement[] =>
  (document.body as unknown as PageElement).all(fits);
const unheard = (element: PageElement) =>
  element.around((at) => at.getAttribute('aria-hidden') === 'true') !== null;

describe.each(LANGUAGES)('the landing page without its phone: %s', (locale) => {
  it('arrives with all its words and links, before any script has run', async () => {
    const page = await markup(locale);
    expect(missing(wordsOf(page), needed(locale))).toEqual([]);
    expect(
      missing(
        page,
        linksNeeded(locale).map((link) => `href="${link}"`),
      ),
    ).toEqual([]);
    for (const part of ['how', 'example', 'safe']) expect(page).toContain(`id="${part}"`);
  });

  it('is whole in a browser without WebGL, with pictures in the place of the phone', async () => {
    expect(typeof WebGL2RenderingContext).toBe('undefined');
    const device = { lang: `${locale}-IN`, voiceURI: 'voice', name: 'voice' };
    const quiet = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const speechSynthesis = { getVoices: () => [device], cancel: () => undefined, ...quiet };
    Object.assign(window, { speechSynthesis });
    vi.stubGlobal('SpeechSynthesisUtterance', function Utterance() {});
    const page = await open(locale);
    expect(missing(page.words(), needed(locale))).toEqual([]);
    expect(page.links()).toEqual(expect.arrayContaining(linksNeeded(locale)));
    expect(page.buttons()).toContain(CATALOGS[locale].HearExample.play);
    const [canvas] = drawn((at) => at.tagName === 'CANVAS');
    expect(canvas?.around((at) => 'phone' in at.dataset)?.dataset['phone']).toBe('off');
  });
});

/**
 * What a label on the phone is about, and the sentence of the page's own
 * text that tells it in full. A label not listed here needs its sentence.
 */
function toldBy(locale: TestLocale): Readonly<Record<string, string>> {
  const { Landing } = CATALOGS[locale];
  return {
    'check amount': Landing.step2,
    'check person': describeSample(locale).text,
    'check approve': Landing.step3,
    'open glass': Landing.step3,
    'open display': Landing.step2,
    'open tray': Landing.safe2,
    'open back': locale === 'en' ? 'pen source' : 'ओपन सोर्स',
    'tray passkey': Landing.beta,
    'tray ai': Landing.safe2,
    'tray fee': Landing.safe3,
  };
}

describe.each(LANGUAGES)('the phone, to a screen reader: %s', (locale) => {
  const labels = () => drawn((at) => at.hasAttribute('data-phone-note'));

  it('says nothing: not its picture, its labels or its stills', async () => {
    await open(locale);
    const canvases = drawn((at) => at.tagName === 'CANVAS');
    expect(canvases.length).toBeGreaterThan(0);
    expect(labels().length).toBeGreaterThan(0);
    expect([...canvases, ...labels()].filter((each) => !unheard(each))).toEqual([]);
    const stills = drawn((at) => at.tagName === 'IMG' && !unheard(at));
    expect(stills.map((still) => still.getAttribute('alt'))).toEqual(stills.map(() => ''));
  });

  it('has a sentence on the page for what each label points at', async () => {
    const page = await open(locale);
    const sentences = toldBy(locale);
    const untold = labels().filter((label) => {
      const about = ['data-phone-note', 'data-at'].map((mark) => label.getAttribute(mark));
      const sentence = sentences[about.join(' ')];
      return sentence === undefined || !page.words().includes(sentence);
    });
    expect(untold.map((label) => label.words())).toEqual([]);
  });

  it('shows a payment the page also tells in words', async () => {
    const page = await open(locale);
    const { command } = await phoneScreenWords();
    expect(missing(page.words(), [command, '1.5 USDC', 'Mummy', '₹135'])).toEqual([]);
  });
});
