'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { MAX_RECORDING_SECONDS } from './limits';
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

function labelKey(state: TalkState): 'talk' | 'send' | 'opening' | 'sending' {
  if (state.phase === 'listening') return 'send';
  if (state.phase === 'opening' || state.phase === 'sending') return state.phase;
  return 'talk';
}

/**
 * The push-to-talk button: hold to talk and let go to send, or tap, talk
 * and tap again. Space and Enter do the same from a keyboard. While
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
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          aria-pressed={listening}
          className={`${listening ? PRIMARY_BUTTON : SECONDARY_BUTTON} touch-none select-none`}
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
          {t(`button.${labelKey(state)}`)}
        </button>
        {busy && (
          <button type="button" className={SECONDARY_BUTTON} onClick={talk.cancel}>
            {t('button.cancel')}
          </button>
        )}
      </div>
      {listening && <p role="status">{t('listening', { seconds, max: MAX_RECORDING_SECONDS })}</p>}
    </div>
  );
}
