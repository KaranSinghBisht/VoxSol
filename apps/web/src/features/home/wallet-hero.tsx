import { getTranslations } from 'next-intl/server';

/** Above "Sign in" on the wallet page, for someone not signed in yet. */
export async function WalletHero() {
  const t = await getTranslations('Landing');
  return (
    <div className="relative z-10 flex flex-col gap-6 lg:col-start-1 lg:self-end">
      <h2 className="wide text-[clamp(2.7rem,11.4vw,4.5rem)] leading-[1.02] tracking-[-0.045em] text-balance lg:text-[clamp(4rem,6.6vw,7rem)] [&:lang(hi)]:text-[clamp(3rem,13vw,5rem)] [&:lang(hi)]:leading-[1.2] [&:lang(hi)]:tracking-normal lg:[&:lang(hi)]:text-[clamp(4rem,7vw,7rem)]">
        {t('walletTitle')}
      </h2>
      <p className="max-w-[36ch] text-lg leading-relaxed text-muted-foreground lg:text-xl lg:leading-relaxed">
        {t('walletText')}
      </p>
    </div>
  );
}
