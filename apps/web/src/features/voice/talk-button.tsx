'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { VoiceIcon } from '@/ui/icons';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { MAX_RECORDING_SECONDS } from './limits';
import { ListeningBall } from './listening-ball';
import type { TalkState } from './push-to-talk';
import type { Talk } from './use-voice';

/** Whole seconds since `startedAt`, ticking while listening, for the visible counter. */
function useElapsedSeconds(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
}

const TALK_KEYS = new Set([' ', 'Enter']);

/** The whole button: the mic on its ball, and under it what a press does now. */
const TALK =
  'group flex flex-col items-center gap-3 rounded-2xl p-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring';
/** The mic on the ball. While it listens the ball is all there is to see. */
const MIC =
  'relative flex size-20 items-center justify-center rounded-full bg-voice text-voice-foreground ring-8 ring-background transition-[transform,opacity] duration-200 group-active:scale-95 motion-reduce:transition-none [&_svg]:size-9';

function labelKey(state: TalkState): 'talk' | 'send' | 'opening' | 'sending' {
  if (state.phase === 'listening') return 'send';
  if (state.phase === 'opening' || state.phase === 'sending') return state.phase;
  return 'talk';
}

/** The mic on its ball of dots, which takes the mic's place while VoxSol listens or works. */
function MicFace({ state }: { readonly state: TalkState }) {
  const busy = state.phase === 'listening' || state.phase === 'sending';
  return (
    <span className="relative flex size-64 items-center justify-center">
      <ListeningBall
        startedAt={state.phase === 'listening' ? state.startedAt : null}
        working={state.phase === 'opening' || state.phase === 'sending'}
      />
      <span className={`${MIC} ${busy ? 'scale-50 opacity-0' : ''}`}>
        <VoiceIcon />
      </span>
    </span>
  );
}

/**
 * The push-to-talk button, a large mic on a ball of dots: hold to talk and let go to
 * send, or tap, talk and tap again. Space and Enter do the same from a keyboard. While
 * listening it says so, with a counter to the hard cap, and Cancel stops at
 * once without sending.
 */
export function TalkButton({ talk }: { readonly talk: Talk }) {
  const t = useTranslations('Voice');
  const { state } = talk;
  const listening = state.phase === 'listening';
  const seconds = useElapsedSeconds(listening ? state.startedAt : null);
  const busy = listening || state.phase === 'opening' || state.phase === 'sending';
  const keyDown = (event: KeyboardEvent) => {
    if (!TALK_KEYS.has(event.key)) return;
    event.preventDefault();
    if (!event.repeat) talk.down();
  };
  const keyUp = (event: KeyboardEvent) => {
    if (!TALK_KEYS.has(event.key)) return;
    event.preventDefault();
    talk.up();
  };
  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        aria-pressed={listening}
        className={`${TALK} touch-none select-none`}
        onPointerDown={(event) => {
          event.preventDefault();
          talk.down();
        }}
        onPointerUp={talk.up}
        onKeyDown={keyDown}
        onKeyUp={keyUp}
        onContextMenu={(event) => {
          event.preventDefault();
        }}
      >
        <MicFace state={state} />
        <span className="text-xl font-semibold">{t(`button.${labelKey(state)}`)}</span>
      </button>
      {busy && (
        <button type="button" className={SECONDARY_BUTTON} onClick={talk.cancel}>
          {t('button.cancel')}
        </button>
      )}
      {listening && (
        <p role="status" className="tabular-nums text-muted-foreground">
          {t('listening', { seconds, max: MAX_RECORDING_SECONDS })}
        </p>
      )}
    </div>
  );
}
