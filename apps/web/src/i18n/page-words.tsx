import { NextIntlClientProvider, type Messages } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import type { ReactNode } from 'react';

/** A group of words in the catalogue, such as "Auth". */
export type WordsGroup = keyof Messages;

/** What the browser's part of every page reads: the header, and the screen for a page that failed. */
export const EVERY_PAGE = [
  'Error',
  'Header',
  'LanguageSwitch',
] as const satisfies readonly WordsGroup[];

interface PageWordsProps {
  /** What this page's browser code reads, besides what every page's does. */
  readonly names?: readonly WordsGroup[];
  readonly children: ReactNode;
}

/**
 * Gives the browser the words this page needs and no others. The whole
 * catalogue is 80 KB in English and 165 KB in Hindi, and no page can be
 * cached, so whatever goes in here is sent again on every visit. The
 * signed-in screens read most of it: they load the whole catalogue with their
 * own code, as a file the browser keeps (all-words.tsx).
 *
 * test/page-words.test.ts follows each page's imports and fails when a page
 * reads words it does not name here.
 */
export async function PageWords({ names = [], children }: PageWordsProps) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const groups = new Set<string>([...EVERY_PAGE, ...names]);
  const words = Object.fromEntries(Object.entries(messages).filter(([group]) => groups.has(group)));
  return (
    <NextIntlClientProvider locale={locale} messages={words}>
      {children}
    </NextIntlClientProvider>
  );
}
