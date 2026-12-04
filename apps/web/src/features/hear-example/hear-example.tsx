import { getLocale, getTranslations } from 'next-intl/server';
import { CARD } from '@/ui/styles';
import { describeSample } from './sample-preview';
import { SpeakExample } from './speak-example';
import { SPEECH_LANG, splitSentences } from './speech';

const TITLE_ID = 'hear-example-title';
const TERM = 'text-sm font-medium text-muted-foreground';

/**
 * "Hear an example" for signed-out visitors: a spoken command, the preview
 * VoxSol would show for it, and the words it would say, with a button that
 * speaks them in the device's own voice. A server component: the preview
 * comes from @voxsol/spoken-preview here, and only its sentences reach the
 * browser.
 */
export async function HearExample() {
  const locale = await getLocale();
  const t = await getTranslations('HearExample');
  const preview = describeSample(locale);

  return (
    <section aria-labelledby={TITLE_ID} className={CARD}>
      <h2 id={TITLE_ID} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('label')}</p>
      <dl className="flex flex-col gap-3 break-words">
        <div className="flex flex-col gap-1">
          <dt className={TERM}>{t('youSay')}</dt>
          {/* On Hindi pages the command is Hinglish typed in Latin script. */}
          <dd lang={locale === 'hi' ? 'hi-Latn' : undefined} className="text-lg font-medium">
            “{t('command')}”
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className={TERM}>{t('shows')}</dt>
          <dd className="rounded-md bg-muted p-3">{preview.text}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className={TERM}>{t('says')}</dt>
          <dd>{preview.speech}</dd>
        </div>
      </dl>
      <SpeakExample sentences={splitSentences(preview.speech)} tag={SPEECH_LANG[locale]} />
    </section>
  );
}
