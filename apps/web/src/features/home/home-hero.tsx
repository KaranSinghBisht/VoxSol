import { getTranslations } from 'next-intl/server';
import { ON_FIELD } from '@/ui/styles';
import { VoiceLine } from '@/ui/voice-line';

/** What VoxSol is, for someone who hasn't signed in. */
export async function HomeHero() {
  const t = await getTranslations('Home');
  // One short sentence a line: "Say it." / "Hear it." / "Then send."
  const sentences = t('tagline').split(/(?<=[.।])\s+/u);
  return (
    <div className={`${ON_FIELD} pt-8 pb-10`}>
      <VoiceLine />
      <p className="text-5xl leading-[1.05] font-bold tracking-tight text-balance [&:lang(hi)]:leading-[1.25]">
        {sentences.map((sentence) => (
          <span key={sentence} className="block leading-[inherit]">
            {sentence}{' '}
          </span>
        ))}
      </p>
      <p className="mt-5 text-lg text-muted-foreground">{t('description')}</p>
    </div>
  );
}
