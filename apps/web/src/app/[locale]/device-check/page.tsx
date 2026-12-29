import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DeviceCheckView } from '@/features/allowance/device/device-check-view';
import { PageHeader } from '@/features/home/page-header';
import { PageWords } from '@/i18n/page-words';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('DeviceCheck');
  return { title: `${t('pageTitle')} | VoxSol` };
}

/** A browser check for the AI allowance's device key. No sign-in, no wallet, no money. */
export default function DeviceCheckPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-5 py-8 break-words">
        <PageWords names={['DeviceCheck']}>
          <DeviceCheckView />
        </PageWords>
      </main>
    </div>
  );
}
