import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { connection } from 'next/server';
import { readPrivyPublicEnv } from '@/features/auth/public-env';
import { SetupNotice } from '@/features/auth/setup-notice';
import { ErrorReporting } from '@/observability/browser/error-reporting';
import { readSentryConfig } from '@/observability/sentry-config';
import { COUNTRY_HEADER } from '@/features/onboarding/served-region';
import { countryOf, flagColours, flagVariables } from '@/theme/flag-colours';
import { siteOrigins } from '@/server/route-origin';
import { fontVariables } from '@/theme/fonts';
import '../globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    // The page's ground, as in globals.css.
    { media: '(prefers-color-scheme: light)', color: '#eceeed' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0c0c' },
  ],
};

/** What the share card's links are built on: this site's own address, where the server knows it. */
function metadataBase(): URL | null {
  const site = siteOrigins(process.env, '');
  const origin = site.ok ? site.origins[0] : undefined;
  return origin === undefined ? null : new URL(origin);
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Metadata');
  const home = await getTranslations('Home');
  return {
    metadataBase: metadataBase(),
    title: 'VoxSol',
    description: t('description'),
    // The card a shared link shows, with a picture of the landing page's first screen.
    openGraph: {
      type: 'website',
      siteName: 'VoxSol',
      title: `VoxSol | ${home('tagline')}`,
      description: t('description'),
      images: [{ url: '/share.jpg', width: 1200, height: 630, alt: t('shareAlt') }],
    },
    twitter: { card: 'summary_large_image' },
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
  // The wave, the glow and the logo wear the visitor's country's colours.
  const country = countryOf((await headers()).get(COUNTRY_HEADER));

  return (
    <html
      lang={locale}
      className={fontVariables}
      style={flagVariables(flagColours(country))}
      data-country={country ?? undefined}
      data-error-reporting={reporting ? 'on' : undefined}
    >
      <body>
        <NextIntlClientProvider>{privy ? children : <SetupNotice />}</NextIntlClientProvider>
        {reporting && <ErrorReporting />}
      </body>
    </html>
  );
}
