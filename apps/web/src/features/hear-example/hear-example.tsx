import type { Locale } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { PhoneSlot } from '@/features/phone/phone-slot';
import { VoiceLine } from '@/ui/voice-line';
import { describeSample } from './sample-preview';
import { SpeakExample } from './speak-example';
import { SPEECH_LANG, splitSentences } from './speech';

const TITLE_ID = 'hear-example-title';
const TERM = 'text-sm text-muted-foreground';

/**
 * The landing page's example, on black across the whole window: what you
 * say, what VoxSol shows, and what it says, read out by the browser's own
 * voice while the phone beside it turns to dots and rings with it. The
 * words come from the same preview library the real check uses.
 */
export async function HearExample() {
  const locale = await getLocale();
  const t = await getTranslations('HearExample');

  return (
    <section
      id="example"
      data-phone-cue="speak"
      data-in="example"
      aria-labelledby={TITLE_ID}
      className="on-dark scroll-mt-16 overflow-hidden dark:shadow-none"
    >
      <div className="mx-auto grid w-full max-w-[108rem] px-5 py-16 lg:min-h-svh lg:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] lg:gap-x-12 lg:px-10 lg:pt-28 lg:pb-16">
        <div className="flex flex-col justify-center gap-8">
          <div className="flex flex-col gap-3">
            <h2
              id={TITLE_ID}
              className="wide text-[clamp(2.1rem,8.4vw,3rem)] leading-[1.06] tracking-[-0.035em] text-balance lg:text-[clamp(3rem,4.6vw,4.75rem)] [&:lang(hi)]:leading-[1.25] [&:lang(hi)]:tracking-normal"
            >
              {t('title')}
            </h2>
            <p className="max-w-[48ch] text-sm text-muted-foreground">{t('label')}</p>
          </div>
          <ExampleWords locale={locale} />
        </div>
        <PhoneSlot
          name="example"
          still="speak"
          className="order-first mb-6 h-[30rem] lg:order-none lg:-me-10 lg:my-auto lg:h-[min(50rem,calc(100svh-7rem))]"
        />
      </div>
    </section>
  );
}

/** The three lines: said, shown and spoken. */
async function ExampleWords({ locale }: { readonly locale: Locale }) {
  const t = await getTranslations('HearExample');
  const preview = describeSample(locale);
  return (
    <dl className="flex flex-col gap-7 break-words">
      <div className="flex flex-col gap-2">
        <dt className={TERM}>{t('youSay')}</dt>
        {/* On Hindi pages the command is Hinglish typed in Latin script. */}
        <dd
          lang={locale === 'hi' ? 'hi-Latn' : undefined}
          className="text-2xl font-semibold lg:text-3xl"
        >
          “{t('command')}”
        </dd>
      </div>
      <div className="flex flex-col gap-3">
        <dt className={TERM}>{t('shows')}</dt>
        <dd className="flex max-w-[34rem] flex-col gap-4">
          <VoiceLine />
          <p className="text-2xl leading-snug font-semibold lg:text-[1.75rem] [&:lang(hi)]:leading-normal">
            {preview.text}
          </p>
        </dd>
      </div>
      <div className="flex flex-col gap-3">
        <dt className={TERM}>{t('says')}</dt>
        <dd className="flex flex-col gap-5">
          <p className="max-w-[52ch] text-muted-foreground">{preview.speech}</p>
          <SpeakExample sentences={splitSentences(preview.speech)} tag={SPEECH_LANG[locale]} />
        </dd>
      </div>
    </dl>
  );
}
