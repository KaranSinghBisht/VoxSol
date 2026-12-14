import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DeviceCheckView } from '@/features/allowance/device/device-check-view';
import { LEGAL_LINK } from '@/features/legal/legal-link-style.ts';
import { LanguageSwitch } from '@/i18n/language-switch';
import { Link } from '@/i18n/navigation';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('DeviceCheck');
  return { title: `${t('pageTitle')} | VoxSol` };
}

/** A browser check for the AI allowance's device key. No sign-in, no wallet, no money. */
export default async function DeviceCheckPage() {
  const t = await getTranslations('Legal');
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between gap-3">
        <Link href="/" className={LEGAL_LINK}>
          {t('home')}
        </Link>
        <LanguageSwitch />
      </header>
      <main className="flex flex-1 flex-col gap-4 py-8 break-words">
        <DeviceCheckView />
      </main>
    </div>
  );
}
