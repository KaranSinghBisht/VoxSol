// Every page anyone can open without signing in, as the server draws it for
// their visit and their browser then has it, in both languages.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { newDevice } from '@/features/allowance/test/browser-world';
import { loadLegalDocument } from '@/features/legal/document';
import { flagColours } from '@/theme/flag-colours';
import type { Page } from '@/testing/open-page';
import { PageElement } from '@/testing/page-dom';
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  newDevice();
});

const LANGUAGES = ['en', 'hi'] as const satisfies readonly TestLocale[];
const landing = (visit: Visit = {}) => openServedPage(visitor, LandingPage, visit);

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
  it.each(LANGUAGES)(
    'says what VoxSol is, and every link on it leads somewhere: %s',
    async (locale) => {
      const page = await landing({ locale });
      const said =
        locale === 'en'
          ? ['How a payment works', 'Open wallet', 'Send 1.5 USDC to Mummy', 'Only you can move it']
          : ['पेमेंट कैसे होता है', 'वॉलेट खोलें'];
      for (const words of said) expect(page.words()).toContain(words);
      leadsSomewhere(page, locale);
      expect(page.links()).toContain(`/${locale}/wallet`);
    },
  );

  /** The window: how wide it is, and whether its owner asked for less motion. */
  function screen({ wide = false, still = false }): void {
    const quiet = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const matches = (query: string) => (query.includes('reduce') ? still : wide);
    Object.assign(window, {
      matchMedia: (query: string) => ({ matches: matches(query), ...quiet }),
    });
  }

  const STEPS = ['Say it or type it', 'VoxSol checks it on Solana', 'Hear it, then approve'];
  const shown = (page: Page) => STEPS.filter((step) => page.button(step).chosen);
  const passes = (page: Page, ms: number) => page.act(() => vi.advanceTimersByTimeAsync(ms));

  it('plays a payment step by step on a phone, until someone picks a step', async () => {
    screen({});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = await landing({ inView: true });
    expect(shown(page)).toEqual([STEPS[0]]);
    await passes(page, 4_200);
    expect(shown(page)).toEqual([STEPS[1]]);
    await passes(page, 4_200);
    await passes(page, 4_200);
    expect(shown(page)).toEqual([STEPS[0]]);
    await page.press('Hear it, then approve');
    expect(shown(page)).toEqual([STEPS[2]]);
    await passes(page, 20_000);
    expect(shown(page)).toEqual([STEPS[2]]);
  });

  it('does not play by itself unseen, or for someone who asked for less motion', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (const [still, inView] of [
      [true, true],
      [false, false],
    ] as const) {
      screen({ still });
      const page = await landing({ inView });
      await passes(page, 20_000);
      expect(shown(page)).toEqual([STEPS[0]]);
      await page.press('Hear it, then approve');
      expect(shown(page)).toEqual([STEPS[2]]);
      await page.leave();
    }
  });

  it('scrolls to a step on a wide screen, where scrolling chooses it', async () => {
    screen({ wide: true });
    const scrolled = vi.spyOn(PageElement.prototype, 'scrollIntoView');
    const page = await landing();
    await page.press('VoxSol checks it on Solana');
    const [to] = scrolled.mock.contexts as PageElement[];
    expect(to?.words()).toContain('Your phone tries the payment on the Solana network first');
    expect(shown(page)).toEqual([STEPS[0]]);
  });

  const COLOURS = "The wave wears your country's colours. Try another:";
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
