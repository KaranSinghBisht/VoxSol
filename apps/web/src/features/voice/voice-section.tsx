'use client';

import { useLocale, useTranslations } from 'next-intl';
import { CARD } from '@/ui/styles';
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
      <p className={NOTE}>{t('micNote')}</p>
      <TalkButton talk={talk} />
      {state.phase === 'heard' && <HeardCommand answer={state.answer} place={place} />}
      {state.phase === 'failed' && <p role="status">{t(`failed.${state.reason}`)}</p>}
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
      <h2 id="voice-title" className="text-xl font-bold">
        {t('title')}
      </h2>
      <p>{t('intro')}</p>
      <p className={NOTE}>{t('privacy')}</p>
      {state === 'ready' ? <Talking place={place} /> : <p role="status">{t(`paused.${state}`)}</p>}
      <ExamplePreview />
    </section>
  );
}
