import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as rootParams from 'next/root-params';
import { MESSAGES } from './messages';
import { routing } from './routing';

export default getRequestConfig(async ({ locale: override }) => {
  // Server Actions and Route Handlers can't read root params yet, so they
  // pass a locale explicitly (getTranslations({ locale, ... })).
  const locale = override ?? (await rootParams.locale());
  if (!hasLocale(routing.locales, locale)) notFound();

  // Users are in India; a fixed zone keeps server and browser dates in step.
  return { locale, messages: MESSAGES[locale], timeZone: 'Asia/Kolkata' };
});
