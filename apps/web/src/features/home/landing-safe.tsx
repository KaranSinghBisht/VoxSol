import { getLocale, getTranslations } from 'next-intl/server';
import { PhoneNote } from '@/features/phone/phone-slot';
import { WIDTH } from './landing-hero';
import { HEADING } from './landing-how';
import { PhoneTrack } from './phone-track';

/** Each promise, and the part of the board it is about. */
const PROMISES = [
  ['safe1', 'passkey', 'notePasskey', 'right', 'top-[6%] !right-auto left-[31%]'],
  ['safe2', 'ai', 'noteAi', 'right', 'top-[8%]'],
  ['safe3', 'fee', 'noteFee', 'right', 'top-[82%]'],
] as const;

/** What keeps the money safe: the phone comes apart, then its board shows the three promises. */
export async function LandingSafe() {
  const t = await getTranslations('Landing');
  const locale = await getLocale();
  return (
    <section
      id="safe"
      aria-labelledby="landing-safe"
      data-phone-cue="open"
      data-in="safe"
      data-phone-top
      className={`${WIDTH} scroll-mt-16`}
    >
      <PhoneTrack
        slot="safe"
        still={`open-${locale}`}
        notes={<InsideNotes />}
        heading={
          <h2
            id="landing-safe"
            className={`${HEADING} max-w-[11ch] [&:lang(hi)]:max-w-[16ch] pt-24 pb-6 lg:pt-44`}
          >
            {t('safeTitle')}
          </h2>
        }
      >
        <div
          data-phone-cue="open"
          data-in="safe"
          className="flex min-h-[46svh] flex-col justify-center lg:mb-[46svh] lg:min-h-0"
        >
          <p className="max-w-[34ch] text-xl leading-relaxed text-muted-foreground">
            {t('safeText')}
          </p>
        </div>
        <Promises />
      </PhoneTrack>
    </section>
  );
}

/** What stands between the money and everyone else, each with its part of the board. */
async function Promises() {
  const t = await getTranslations('Landing');
  return (
    <ul
      data-phone-cue="board"
      data-in="safe"
      className="flex flex-col justify-center gap-10 pt-6 pb-16 lg:min-h-svh lg:gap-14 lg:py-0"
    >
      {PROMISES.map(([promise]) => (
        <li key={promise} className="flex flex-col gap-2.5">
          <h3 className="wide text-xl leading-tight lg:text-[1.7rem]">{t(`${promise}Title`)}</h3>
          <p className="max-w-[44ch] text-lg leading-relaxed text-muted-foreground">{t(promise)}</p>
        </li>
      ))}
    </ul>
  );
}

/** The layers, top to bottom, with their labels in one column beside them. */
const LAYERS = [
  ['glass', 'noteGlass', 'top-[14%]'],
  ['display', 'noteDisplay', 'top-[31%]'],
  ['board', 'noteBoard', 'top-[50%]'],
  ['back', 'noteBack', 'top-[72%]'],
] as const;

async function InsideNotes() {
  const t = await getTranslations('Landing');
  return (
    <>
      {LAYERS.map(([at, note, place]) => (
        <PhoneNote
          key={at}
          pose="open"
          at={at}
          side="right"
          title={t(note)}
          text={t(`${note}Text`)}
          className={place}
        />
      ))}
      {PROMISES.map(([, at, note, side, place]) => (
        <PhoneNote
          key={at}
          pose="board"
          at={at}
          side={side}
          title={t(note)}
          text={t(`${note}Text`)}
          className={place}
        />
      ))}
    </>
  );
}
