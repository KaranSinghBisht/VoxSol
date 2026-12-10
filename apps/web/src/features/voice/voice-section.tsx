'use client';

import { useLocale, useTranslations } from 'next-intl';
import { CARD } from '@/ui/styles';
import type { VoiceStatus } from './contract';
import { ExamplePreview } from './example-preview';
import { HeardCommand } from './heard-command';
import { TalkButton } from './talk-button';
import { usePushToTalk } from './use-voice';

const NOTE = 'text-sm text-muted-foreground';

interface VoiceSectionProps {
  /** Whether the user can talk now, as the status route said. */
  readonly state: VoiceStatus['state'];
  /** Opens Send with the heard words in its command entry. */
  readonly onUseInSend: (text: string) => void;
  /** Opens Swap with the heard words in its command entry. */
  readonly onUseInSwap: (text: string) => void;
}

function Talking({
  onUseInSend,
  onUseInSwap,
}: Pick<VoiceSectionProps, 'onUseInSend' | 'onUseInSwap'>) {
  const t = useTranslations('Voice');
  const talk = usePushToTalk(useLocale());
  const { state } = talk;
  return (
    <>
      <p className={NOTE}>{t('micNote')}</p>
      <TalkButton talk={talk} />
      {state.phase === 'heard' && (
        <HeardCommand answer={state.answer} onUseInSend={onUseInSend} onUseInSwap={onUseInSwap} />
      )}
      {state.phase === 'failed' && <p role="status">{t(`failed.${state.reason}`)}</p>}
    </>
  );
}

/**
 * The voice section of the signed-in view, shown only when the server says
 * voice is on: push-to-talk, what was heard and understood, and an example
 * preview read by the browser's own voice (free: example-preview.tsx).
 * When the user's day or the app's month is spent it says so, and
 * everything still works by typing in Send.
 */
export function VoiceSection({ state, onUseInSend, onUseInSwap }: VoiceSectionProps) {
  const t = useTranslations('Voice');
  return (
    <section className={`${CARD} mt-4 flex flex-col gap-3`} aria-labelledby="voice-title">
      <h2 id="voice-title" className="text-xl font-semibold">
        {t('title')}
      </h2>
      <p>{t('intro')}</p>
      <p className={NOTE}>{t('privacy')}</p>
      {state === 'ready' ? (
        <Talking onUseInSend={onUseInSend} onUseInSwap={onUseInSwap} />
      ) : (
        <p role="status">{t(`paused.${state}`)}</p>
      )}
      <ExamplePreview />
    </section>
  );
}
