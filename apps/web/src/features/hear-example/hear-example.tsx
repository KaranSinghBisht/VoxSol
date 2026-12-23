import { getLocale, getTranslations } from 'next-intl/server';
import { ON_FIELD } from '@/ui/styles';
import { VoiceLine } from '@/ui/voice-line';
import { describeSample } from './sample-preview';
import { SpeakExample } from './speak-example';
import { SPEECH_LANG, splitSentences } from './speech';

const TITLE_ID = 'hear-example-title';
const TERM = 'text-sm text-muted-foreground';

/**
 * The landing page's example, on a black panel: what you say, what
 * VoxSol shows, and what it says, read out by the browser's own voice. The
 * words come from the same preview library the real check uses.
 */
export async function HearExample() {
  const locale = await getLocale();
  const t = await getTranslations('HearExample');
  const preview = describeSample(locale);

  return (
    <section
      id="example"
      aria-labelledby={TITLE_ID}
      className={`${ON_FIELD} scroll-mt-24 gap-8 py-8 lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-12 lg:px-12 lg:py-12`}
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h2 id={TITLE_ID} className="wide text-xl leading-snug lg:text-2xl">
            {t('title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('label')}</p>
        </div>
        <dl className="flex flex-col gap-6 break-words">
          <div className="flex flex-col gap-2">
            <dt className={TERM}>{t('youSay')}</dt>
            {/* On Hindi pages the command is Hinglish typed in Latin script. */}
            <dd lang={locale === 'hi' ? 'hi-Latn' : undefined} className="text-3xl font-semibold">
              “{t('command')}”
            </dd>
          </div>
          <div className="flex flex-col gap-3">
            <dt className={TERM}>{t('says')}</dt>
            <dd className="flex flex-col gap-4">
              <p className="text-muted-foreground">{preview.speech}</p>
              <SpeakExample sentences={splitSentences(preview.speech)} tag={SPEECH_LANG[locale]} />
            </dd>
          </div>
        </dl>
      </div>
      <dl>
        <div className="flex h-full flex-col gap-4 rounded-xl bg-[#f8f8f6] p-6 text-[#0d0e0e] lg:p-8">
          <dt className="text-sm text-[#596260]">{t('shows')}</dt>
          <dd className="flex flex-col gap-5">
            <VoiceLine />
            <p className="text-2xl leading-snug font-semibold lg:text-[1.75rem] [&:lang(hi)]:leading-normal">
              {preview.text}
            </p>
          </dd>
        </div>
      </dl>
    </section>
  );
}
