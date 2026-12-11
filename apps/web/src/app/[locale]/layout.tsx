import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { readPrivyPublicEnv } from '@/features/auth/public-env';
import { SetupNotice } from '@/features/auth/setup-notice';
import { ErrorReporting } from '@/observability/browser/error-reporting';
import { readSentryConfig } from '@/observability/sentry-config';
import { fontVariables } from '@/theme/fonts';
import '../globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    // The header's peacock, as in globals.css.
    { media: '(prefers-color-scheme: light)', color: '#0b5650' },
    { media: '(prefers-color-scheme: dark)', color: '#0a433e' },
  ],
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Metadata');
  return {
    title: 'VoxSol',
    description: t('description'),
    applicationName: 'VoxSol',
    appleWebApp: { title: 'VoxSol', statusBarStyle: 'default' },
    // The invite-only beta stays out of search results. Remove this when
    // sign-ups open; the smoke test checks for it until then.
    robots: { index: false, follow: false },
  };
}

export default async function LocaleLayout({ children }: LayoutProps<'/[locale]'>) {
  // The CSP nonce is new on every request, so pages must render per request.
  await connection();
  const locale = await getLocale();
  // Read per request, never inlined at build time, so CI can build without
  // it. Privy itself starts only on the home page, and only when needed.
  const privy = readPrivyPublicEnv(process.env);
  // The same for Sentry. The browser learns only whether reporting is on
  // (the DSN stays here); without it, the browser never loads Sentry's SDK.
  const reporting = readSentryConfig(process.env) !== null;

  return (
    <html
      lang={locale}
      className={fontVariables}
      data-error-reporting={reporting ? 'on' : undefined}
    >
      <body>
        <NextIntlClientProvider>{privy ? children : <SetupNotice />}</NextIntlClientProvider>
        {reporting && <ErrorReporting />}
      </body>
    </html>
  );
}
