import { getLocale, getTranslations } from 'next-intl/server';
import { PhoneNote } from '@/features/phone/phone-slot';
import { WIDTH } from './landing-hero';
import { PhoneTrack } from './phone-track';

export const HEADING =
  'wide text-[clamp(2.1rem,8.4vw,3rem)] leading-[1.06] tracking-[-0.035em] text-balance lg:text-[clamp(3rem,4.6vw,4.75rem)] [&:lang(hi)]:leading-[1.25] [&:lang(hi)]:tracking-normal';

const STEPS = [
  ['step1', 'say'],
  ['step2', 'check'],
  ['step3', 'sent'],
] as const;

/** How a payment goes, a step at a time, with the phone showing each. */
export async function LandingHow() {
  const t = await getTranslations('Landing');
  const locale = await getLocale();
  return (
    <section
      id="how"
      aria-labelledby="landing-how"
      data-phone-cue="say"
      data-in="how"
      data-phone-top
      className={`${WIDTH} scroll-mt-16`}
    >
      <PhoneTrack
        slot="how"
        still={`check-${locale}`}
        notes={<CheckNotes />}
        heading={
          <h2
            id="landing-how"
            className={`${HEADING} max-w-[12ch] [&:lang(hi)]:max-w-[16ch] pt-24 pb-6 lg:pt-44`}
          >
            {t('howTitle')}
          </h2>
        }
      >
        <ol>
          {STEPS.map(([step, pose], index) => (
            <li
              key={step}
              data-phone-cue={pose}
              data-in="how"
              className="flex min-h-[62svh] flex-col justify-center gap-4 lg:min-h-[88svh] lg:gap-5"
            >
              <span className="wide text-xl text-muted-foreground lg:text-4xl">{index + 1}</span>
              <h3 className="wide max-w-[16ch] text-2xl leading-tight tracking-[-0.02em] lg:text-[clamp(2.6rem,3.6vw,4.2rem)] [&:lang(hi)]:tracking-normal">
                {t(`${step}Title`)}
              </h3>
              <p className="max-w-[38ch] text-lg leading-relaxed text-muted-foreground lg:text-xl lg:leading-relaxed">
                {t(step)}
              </p>
            </li>
          ))}
        </ol>
      </PhoneTrack>
    </section>
  );
}

async function CheckNotes() {
  const t = await getTranslations('Landing');
  return (
    <>
      <PhoneNote
        pose="check"
        at="amount"
        side="right"
        title={t('noteAmount')}
        text={t('noteAmountText')}
        className="top-[24%]"
      />
      <PhoneNote
        pose="check"
        at="person"
        side="left"
        title={t('notePerson')}
        text={t('notePersonText')}
        className="top-[40%]"
      />
      <PhoneNote
        pose="check"
        at="approve"
        side="right"
        title={t('noteApprove')}
        text={t('noteApproveText')}
        className="top-[78%]"
      />
    </>
  );
}
