import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import en from '../../messages/en.json';
import hi from '../../messages/hi.json';

const MESSAGES = { en, hi } as const;

/** For tests: a screen's markup in one language, as the browser first gets it. Effects do not run. */
export function renderScreen(screen: ReactNode, locale: keyof typeof MESSAGES = 'en'): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Kolkata">
      {screen}
    </NextIntlClientProvider>,
  );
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
