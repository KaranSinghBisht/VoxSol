import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { AuthProvider } from '@/features/auth/auth-provider';
import { readPrivyPublicEnv } from '@/features/auth/public-env';
import { SetupNotice } from '@/features/auth/setup-notice';
import { fontVariables } from '@/theme/fonts';
import '../globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0a' },
  ],
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Metadata');
  return {
    title: 'VoxSol',
    description: t('description'),
    applicationName: 'VoxSol',
    appleWebApp: { title: 'VoxSol', statusBarStyle: 'default' },
  };
}

export default async function LocaleLayout({ children }: LayoutProps<'/[locale]'>) {
  // The CSP nonce is new on every request, so pages must render per request.
  await connection();
  const locale = await getLocale();
  // Read per request, never inlined at build time, so CI can build without it.
  const privy = readPrivyPublicEnv(process.env);

  return (
    <html lang={locale} className={fontVariables}>
      <body>
        <NextIntlClientProvider>
          {privy ? (
            <AuthProvider appId={privy.appId} clientId={privy.clientId}>
              {children}
            </AuthProvider>
          ) : (
            <SetupNotice />
          )}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
