import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '../../messages/en.json';
import hi from '../../messages/hi.json';

const MESSAGES = { en, hi } as const;

export type TestLocale = keyof typeof MESSAGES;

/** Words the page does not have fail the test: a person would see their name, such as "Auth.signIn". */
function noWords(problem: Error): never {
  throw problem;
}

/** For tests: a screen with the app's own words in one language around it. */
export function inLanguage(screen: ReactNode, locale: TestLocale = 'en'): ReactNode {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={MESSAGES[locale]}
      timeZone="Asia/Kolkata"
      onError={noWords}
    >
      {screen}
    </NextIntlClientProvider>
  );
}

/** For tests: a screen's markup in one language, as the browser first gets it. Effects do not run. */
export function renderScreen(screen: ReactNode, locale: TestLocale = 'en'): string {
  return renderToStaticMarkup(inLanguage(screen, locale));
}

/** What a person reads: the markup without its tags, one space between pieces. */
export function wordsOf(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}
