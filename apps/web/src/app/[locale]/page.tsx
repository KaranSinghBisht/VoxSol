import { getTranslations } from 'next-intl/server';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { SessionPanel } from '@/features/auth/session-panel';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { LanguageSwitch } from '@/i18n/language-switch';

export default async function HomePage() {
  const t = await getTranslations('Home');

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header className="flex justify-end">
        <LanguageSwitch />
      </header>
      <main className="flex flex-1 flex-col justify-center gap-4 py-12">
        <h1 className="text-5xl font-bold tracking-tight">VoxSol</h1>
        <p className="text-2xl font-semibold">{t('tagline')}</p>
        <p className="text-lg text-muted-foreground">{t('description')}</p>
        {/* Signed in: balances, then the wallet with receive and sign-out, then safety. */}
        <PortfolioCard />
        <SessionPanel />
        <SafetyChecklist />
      </main>
    </div>
  );
}
