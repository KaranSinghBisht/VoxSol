import { getLocale, getTranslations } from 'next-intl/server';
import { CARD, ON_FIELD } from '@/ui/styles';
import { VoiceLine } from '@/ui/voice-line';
import { describeSample } from './sample-preview';
import { SpeakExample } from './speak-example';
import { SPEECH_LANG, splitSentences } from './speech';

const TITLE_ID = 'hear-example-title';
const TERM = 'text-sm text-muted-foreground';

/**
 * "Hear an example" for signed-out visitors: a spoken command, the preview
 * VoxSol would show for it, and the words it would say, with a button that
 * speaks them in the browser's voice. A server component: the preview
 * comes from @voxsol/spoken-preview here, and only its sentences reach the
 * browser.
 */
export async function HearExample() {
  const locale = await getLocale();
  const t = await getTranslations('HearExample');
  const preview = describeSample(locale);

  return (
    <section aria-labelledby={TITLE_ID} className={CARD}>
      <h2 id={TITLE_ID} className="text-xl font-bold">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('label')}</p>
      <dl className="flex flex-col gap-4 break-words">
        <div className="flex flex-col gap-1">
          <dt className={TERM}>{t('youSay')}</dt>
          {/* On Hindi pages the command is Hinglish typed in Latin script. */}
          <dd lang={locale === 'hi' ? 'hi-Latn' : undefined} className="text-2xl font-semibold">
            “{t('command')}”
          </dd>
        </div>
        <div className={`${ON_FIELD} gap-1 pt-4 pb-6`}>
          <dt className={TERM}>{t('shows')}</dt>
          <dd>
            <VoiceLine />
            <p className="text-2xl leading-snug font-semibold [&:lang(hi)]:leading-normal">
              {preview.text}
            </p>
          </dd>
          <dt className={`${TERM} mt-4`}>{t('says')}</dt>
          <dd className="flex flex-col gap-4">
            <p>{preview.speech}</p>
            <SpeakExample sentences={splitSentences(preview.speech)} tag={SPEECH_LANG[locale]} />
          </dd>
        </div>
      </dl>
    </section>
  );
}
