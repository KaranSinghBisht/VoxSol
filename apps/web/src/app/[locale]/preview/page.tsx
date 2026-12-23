import { getLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { SAMPLE_DIFF, describeSample } from '@/features/hear-example/sample-preview';
import { HomeLink } from '@/features/home/home-link';
import { PreviewApp } from '@/features/preview/preview-app';
import { LanguageSwitch } from '@/i18n/language-switch';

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
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:px-8">
          <h1>
            <HomeLink />
          </h1>
          <LanguageSwitch />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-5 pt-6 pb-6 has-[[data-section-bar]]:pb-28 lg:px-8 lg:pt-10 lg:has-[[data-section-bar]]:pb-6">
        <PreviewApp preview={{ ...sample, diff: SAMPLE_DIFF }} />
      </main>
    </div>
  );
}
