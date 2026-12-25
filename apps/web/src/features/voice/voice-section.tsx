'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Disclosure } from '@/ui/disclosure';
import { DotField } from '@/ui/dot-field';
import { PageSection } from '@/ui/page-section';
import { CARD_FIELD } from '@/ui/styles';
import type { AskPlace } from '@/features/ask/ask-outcome';
import type { VoiceStatus } from './contract';
import { ExamplePreview } from './example-preview';
import { HeardCommand } from './heard-command';
import { TalkButton } from './talk-button';
import { usePushToTalk } from './use-voice';

interface VoiceSectionProps {
  /** Whether the user can talk now, as the status route said. */
  readonly state: VoiceStatus['state'];
  /** Whose words these are, and where a main-wallet payment goes: the same as Ask's. */
  readonly place: AskPlace;
}

/**
 * The mic, with what to say under it, then the answer right below, where a
 * phone shows it without scrolling. Once something was heard the panel
 * leaves its room to the answer; the mic stays, for the next command.
 */
function Talking({ place }: Pick<VoiceSectionProps, 'place'>) {
  const t = useTranslations('Voice');
  const talk = usePushToTalk(useLocale());
  const { state } = talk;
  const heard = state.phase === 'heard';
  // While it listens or works, the ball is the only thing that moves.
  const calm = state.phase === 'idle' || state.phase === 'failed';
  return (
    <>
      <div
        className={`${CARD_FIELD} relative items-center overflow-hidden pt-6 ${calm ? 'pb-24' : 'pb-6'}`}
      >
        {calm && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-24">
            <DotField reach={0.92} />
          </div>
        )}
        <div className="relative flex flex-col items-center gap-3 text-center">
          <TalkButton talk={talk} />
          {state.phase === 'failed' && <p role="status">{t(`failed.${state.reason}`)}</p>}
          {!heard && (
            <p className="flex flex-col gap-1 text-balance">
              <span className="text-sm text-muted-foreground">{t('say')}</span>{' '}
              <span className="font-medium">{t('sayExample')}</span>
            </p>
          )}
        </div>
      </div>
      {heard && <HeardCommand answer={state.answer} place={place} />}
    </>
  );
}

/**
 * The voice section of the signed-in view, shown only when the server says
 * voice is on: the mic, what was heard and what came of it, then what
 * happens to a recording, always in the open, and an example preview read
 * by the browser's own voice (free: example-preview.tsx). When the user's
 * day or the app's month is spent it says so, and everything still works
 * by typing in Send.
 */
export function VoiceSection({ state, place }: VoiceSectionProps) {
  const t = useTranslations('Voice');
  return (
    <PageSection titleId="voice-title" title={t('title')} intro={t('intro')}>
      {state === 'ready' ? <Talking place={place} /> : <p role="status">{t(`paused.${state}`)}</p>}
      <div className="flex flex-col gap-2 text-sm text-muted-foreground">
        <p>{t('privacy')}</p>
        <p>{t('micNote')}</p>
      </div>
      <Disclosure label={t('example.title')}>
        <ExamplePreview />
      </Disclosure>
    </PageSection>
  );
}
