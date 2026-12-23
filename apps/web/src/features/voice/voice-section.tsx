'use client';

import { useLocale, useTranslations } from 'next-intl';
import { DotField } from '@/ui/dot-field';
import { CARD, ON_FIELD } from '@/ui/styles';
import type { AskPlace } from '@/features/ask/ask-outcome';
import type { VoiceStatus } from './contract';
import { ExamplePreview } from './example-preview';
import { HeardCommand } from './heard-command';
import { TalkButton } from './talk-button';
import { usePushToTalk } from './use-voice';

const NOTE = 'text-sm text-muted-foreground';

interface VoiceSectionProps {
  /** Whether the user can talk now, as the status route said. */
  readonly state: VoiceStatus['state'];
  /** Whose words these are, and where a main-wallet payment goes: the same as Ask's. */
  readonly place: AskPlace;
}

function Talking({ place }: Pick<VoiceSectionProps, 'place'>) {
  const t = useTranslations('Voice');
  const talk = usePushToTalk(useLocale());
  const { state } = talk;
  return (
    <>
      <div className={`${ON_FIELD} relative items-center gap-4 overflow-hidden pt-8 pb-28`}>
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-28">
          <DotField reach={0.92} />
        </div>
        <div className="relative flex flex-col items-center gap-4">
          <TalkButton talk={talk} />
          {state.phase === 'failed' && <p role="status">{t(`failed.${state.reason}`)}</p>}
          <p className={`${NOTE} max-w-[44ch] text-center`}>{t('micNote')}</p>
        </div>
      </div>
      {state.phase === 'heard' && <HeardCommand answer={state.answer} place={place} />}
    </>
  );
}

/**
 * The voice section of the signed-in view, shown only when the server says
 * voice is on: push-to-talk, what was heard and what came of it, and an example
 * preview read by the browser's own voice (free: example-preview.tsx).
 * When the user's day or the app's month is spent it says so, and
 * everything still works by typing in Send.
 */
export function VoiceSection({ state, place }: VoiceSectionProps) {
  const t = useTranslations('Voice');
  return (
    <section className={CARD} aria-labelledby="voice-title">
      <h2 id="voice-title" className="wide text-xl leading-snug">
        {t('title')}
      </h2>
      <p>{t('intro')}</p>
      <p className={NOTE}>{t('privacy')}</p>
      {state === 'ready' ? <Talking place={place} /> : <p role="status">{t(`paused.${state}`)}</p>}
      <ExamplePreview />
    </section>
  );
}
