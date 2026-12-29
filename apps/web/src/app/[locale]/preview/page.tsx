import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { SAMPLE_DIFF, describeSample } from '@/features/hear-example/sample-preview';
import { WalletHeader } from '@/features/home/wallet-header';
import { PreviewApp } from '@/features/preview/preview-app';
import { PAGE_WIDTH } from '@/ui/styles';

/**
 * The signed-in screens with made-up money, for designing on this machine
 * without signing in. It exists only under `next dev`: any other build
 * answers 404. Nothing here reads a wallet, a price or the server.
 */
export default async function PreviewPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  const locale = await getLocale();
  const sample = describeSample(locale);
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <WalletHeader />
      <main
        className={`${PAGE_WIDTH} flex flex-1 flex-col gap-8 pt-8 pb-6 has-[[data-section-bar]]:pb-28 lg:has-[[data-section-bar]]:pb-6`}
      >
        <NextIntlClientProvider locale={locale} messages={await getMessages()}>
          <PreviewApp preview={{ ...sample, diff: SAMPLE_DIFF }} />
        </NextIntlClientProvider>
      </main>
    </div>
  );
}
