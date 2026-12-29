// Every page anyone can open without signing in, as the server draws it for
// their visit and their browser then has it, in both languages.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { newDevice } from '@/features/allowance/test/browser-world';
import { describeSample } from '@/features/hear-example/sample-preview';
import { loadLegalDocument } from '@/features/legal/document';
import { flagColours } from '@/theme/flag-colours';
import type { Page } from '@/testing/open-page';
import type { PageElement } from '@/testing/page-dom';
import type { TestLocale } from '@/testing/render-screen';
import { openServedPage, type HeldVisit, type Visit } from '@/testing/served-page';
import DisclaimerPage, { generateMetadata as ofDisclaimer } from '../[locale]/disclaimer/page';
import NotFound from '../[locale]/not-found';
import LandingPage from '../[locale]/page';
import PrivacyPage, { generateMetadata as ofPrivacy } from '../[locale]/privacy/page';
import TermsPage, { generateMetadata as ofTerms } from '../[locale]/terms/page';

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
const landing = (visit: Visit = {}) => openServedPage(visitor, LandingPage, visit);

const CATALOGS = { en, hi } as const;

/** What the landing page has to say, from its headline to its last line, as someone reads it. */
function wordsOfThePage(locale: TestLocale): string[] {
  const { Header, Home, Landing, HearExample, Footer } = CATALOGS[locale];
  const example = describeSample(locale);
  return [
    ...Home.tagline.split(/(?<=[.।])\s+/u),
    ...[Home.description, Header.openWallet, Landing.beta, Landing.howTitle],
    ...[Landing.step1Title, Landing.step1, Landing.step2Title, Landing.step2],
    ...[Landing.step3Title, Landing.step3],
    ...[HearExample.title, HearExample.label, HearExample.command, example.text, example.speech],
    ...[Landing.safeTitle, Landing.safe1Title, Landing.safe1, Landing.safe2Title, Landing.safe2],
    ...[Landing.safe3Title, Landing.safe3],
    ...[Landing.closeTitle, Landing.closeText, Header.openWallet, Landing.flagText],
    ...[Footer.terms, Footer.privacy, Footer.disclaimer, Footer.risk],
  ];
}

/** The pieces that are missing, or that come before the piece they should follow. */
function outOfOrder(words: string, pieces: readonly string[]): string[] {
  let from = 0;
  return pieces.filter((piece) => {
    const at = words.indexOf(piece, from);
    if (at >= 0) from = at + piece.length;
    return at < 0;
  });
}

/** The elements of the open page that fit, in the order they are read. */
const drawn = (fits: (element: PageElement) => boolean): PageElement[] =>
  (document.body as unknown as PageElement).all(fits);

/** The page file behind one of this site's own links. */
function pageOf(link: string): string {
  const path = link.replace(/^\/(en|hi)/, '');
  return fileURLToPath(new URL(`../[locale]${path}/page.tsx`, import.meta.url));
}

/** Every link on a page leads somewhere that exists. */
function leadsSomewhere(page: Page, locale: TestLocale): void {
  for (const link of page.links()) {
    if (link.startsWith('#')) expect([link, page.holdsPart(link)]).toEqual([link, true]);
    else if (link.startsWith('/')) expect([link, existsSync(pageOf(link))]).toEqual([link, true]);
    else expect(link).toMatch(/^(mailto:support@voxsol\.app$|https:\/\/)/);
  }
  // Only the language switch leaves the language.
  const other = locale === 'en' ? '/hi' : '/en';
  const across = page.links().filter((link) => link === other || link.startsWith(`${other}/`));
  expect(across).toHaveLength(1);
}

describe('the landing page', () => {
  it.each(LANGUAGES)('goes from what VoxSol is to the way in, in order: %s', async (locale) => {
    const page = await landing({ locale });
    expect(outOfOrder(page.words(), wordsOfThePage(locale))).toEqual([]);
    leadsSomewhere(page, locale);
  });

  it.each(LANGUAGES)(
    'opens the wallet from its top, its start and its foot: %s',
    async (locale) => {
      await landing({ locale });
      const ways = drawn((at) => at.getAttribute('href') === `/${locale}/wallet`);
      const { closeTitle } = CATALOGS[locale].Landing;
      const { openWallet } = CATALOGS[locale].Header;
      expect(ways.map((way) => way.words())).toEqual(ways.map(() => openWallet));
      const within = (tag: string) => ways.filter((way) => way.around((at) => at.tagName === tag));
      expect(within('HEADER')).toHaveLength(1);
      expect(within('MAIN')).toHaveLength(1);
      const foot = ways.at(-1)?.around((at) => at.tagName === 'SECTION');
      expect(foot?.words()).toContain(closeTitle);
    },
  );

  it.each(LANGUAGES)('has links down the page, each to the part it names: %s', async (locale) => {
    const page = await landing({ locale });
    const { Landing, HearExample } = CATALOGS[locale];
    for (const [link, name, title] of [
      ['#how', Landing.navHow, Landing.howTitle],
      ['#example', Landing.navExample, HearExample.title],
      ['#safe', Landing.navSafe, Landing.safeTitle],
    ] as const) {
      expect(page.button(name).leads).toBe(link);
      const [part] = drawn((at) => `#${at.getAttribute('id') ?? ''}` === link);
      expect(part?.words()).toContain(title);
    }
  });

  const COLOURS = "See the wave in a country's colours:";
  const wave = () =>
    ['--wave-1', '--wave-2', '--wave-3'].map(
      (name) => document.documentElement.style[name as never],
    );

  it('starts with the visitor’s own country, and tries on any other', async () => {
    const page = await landing({ headers: { 'x-vercel-ip-country': 'JP' } });
    expect(page.holds(COLOURS)).toBe('Japan');
    await page.choose(COLOURS, 'Germany');
    expect(wave()).toEqual(flagColours('DE'));
    await page.choose(COLOURS, "VoxSol's own");
    expect(wave()).toEqual(flagColours(null));
  });

  it('takes a visitor from anywhere else for VoxSol’s own colours', async () => {
    const page = await landing({ headers: { 'x-vercel-ip-country': 'AQ' } });
    expect(page.holds(COLOURS)).toBe("VoxSol's own");
  });

  it('goes back to the top from its own name', async () => {
    const page = await landing();
    const scrollTo = vi.fn();
    Object.assign(window, { scrollTo });
    await page.press('VoxSol');
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });
});

describe('the spoken example', () => {
  /** A device with these voices, which says at once whatever it is given. */
  function voices(...langs: string[]) {
    const said: SpeechSynthesisUtterance[] = [];
    const speechSynthesis = {
      speaking: false,
      pending: false,
      getVoices: () => langs.map((lang) => ({ lang, voiceURI: `voice-${lang}`, name: lang })),
      speak: (utterance: SpeechSynthesisUtterance) => void said.push(utterance),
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

  it('is read out by the device’s own voice, in the page’s language', async () => {
    for (const [locale, lang, play, stop] of [
      ['en', 'en-IN', 'Hear it', 'Stop'],
      ['hi', 'hi-IN', 'सुनें', 'रोकें'],
    ] as const) {
      const said = voices('en-IN', 'hi-IN');
      const page = await landing({ locale });
      await page.press(play);
      expect(page.words()).toContain(said.map(({ text }) => text).join(' '));
      expect(new Set(said.map((each) => [each.lang, each.voice?.voiceURI].join()))).toEqual(
        new Set([`${lang},voice-${lang}`]),
      );
      expect(page.buttons()).toContain(stop);
      await page.act(() => said.at(-1)?.onend?.({} as SpeechSynthesisEvent));
      expect(page.buttons()).toContain(play);
      await page.leave();
    }
  });

  it('stops when asked, and when the page is left', async () => {
    voices('en-IN');
    const cancel = vi.spyOn(window.speechSynthesis, 'cancel');
    const page = await landing();
    await page.press('Hear it');
    const before = cancel.mock.calls.length;
    await page.press('Stop');
    expect(cancel.mock.calls.length).toBeGreaterThan(before);
    expect(page.buttons()).toContain('Hear it');
    await page.press('Hear it');
    const again = cancel.mock.calls.length;
    await page.leave();
    expect(cancel.mock.calls.length).toBeGreaterThan(again);
  });

  it('says so on a device with no voice for it', async () => {
    voices('fr-FR');
    const page = await landing();
    expect(page.words()).toContain('This browser has no English voice to read this out');
    expect(page.buttons()).not.toContain('Hear it');
  });
});

describe('the terms, the privacy notice and the risk disclaimer', () => {
  const PAGES = [
    ['terms', TermsPage, ofTerms],
    ['privacy', PrivacyPage, ofPrivacy],
    ['disclaimer', DisclaimerPage, ofDisclaimer],
  ] as const;

  it.each(PAGES.flatMap((each) => LANGUAGES.map((locale) => [...each, locale] as const)))(
    '%s says the whole document',
    async (name, DocumentPage, metadata, locale) => {
      const page = await openServedPage(visitor, DocumentPage, { locale, path: `/${name}` });
      const { title, blocks } = await loadLegalDocument(name, locale);
      expect(page.words()).toContain(title);
      const said = page.words().replace(/\s/g, '');
      for (const block of blocks) {
        const pieces =
          block.kind === 'heading'
            ? block.content
            : block.kind === 'paragraph'
              ? block.lines.flat()
              : block.kind === 'list'
                ? block.items.flat()
                : [...block.header, ...block.rows.flat()].flat();
        for (const { text } of pieces) expect(said).toContain(text.replace(/\s/g, ''));
      }
      leadsSomewhere(page, locale);
      expect((await metadata()).title).toMatch(/^.+ \| VoxSol$/);
    },
  );
});

describe('a page that is not there', () => {
  it.each(LANGUAGES)('says so and offers two ways on: %s', async (locale) => {
    const page = await openServedPage(visitor, () => <NotFound />, { locale, path: '/nowhere' });
    expect(page.words()).toContain(locale === 'en' ? 'Page not found' : 'पेज नहीं मिला');
    expect(page.links()).toEqual(expect.arrayContaining([`/${locale}`, `/${locale}/wallet`]));
  });
});
