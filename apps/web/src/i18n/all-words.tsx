'use client';

import { NextIntlClientProvider, type Locale, type Messages } from 'next-intl';
import type { ComponentType } from 'react';

/** Each language's whole catalogue, in a file of its own that the browser keeps after one download. */
const CATALOGUES: Readonly<Record<Locale, () => Promise<{ readonly default: Messages }>>> = {
  en: () => import('../../messages/en.json'),
  hi: () => import('../../messages/hi.json'),
};

/**
 * Loads a screen's code and every word of the language together, and gives
 * back the screen with the words around it. For screens that load after the
 * page, whose words the page does not carry (page-words.tsx).
 */
export async function withAllWords<Props extends object>(
  locale: Locale,
  load: () => Promise<ComponentType<Props>>,
): Promise<ComponentType<Props>> {
  const [Screen, { default: words }] = await Promise.all([load(), CATALOGUES[locale]()]);
  return function InAllWords(props: Props) {
    return (
      <NextIntlClientProvider locale={locale} messages={words}>
        <Screen {...props} />
      </NextIntlClientProvider>
    );
  };
}
