'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { createCommandHandoff, type CommandHandoff } from './command-handoff';
import type { VoiceStatus } from './contract';
import { fetchVoiceStatus } from './voice-api';

const API = { getToken: getAccessToken };

/**
 * What the signed-in view needs to offer voice: whether the server says it
 * is on (null while asking, when it is off or when nobody answered: then no
 * voice section), and the hand-off that carries heard words to Send. This
 * file holds only that, so the recorder and the player load with the
 * section, not with the view.
 */
export interface VoiceEntry {
  readonly status: VoiceStatus | null;
  readonly handoff: CommandHandoff;
  /** The section to show for the one picked: home in place of voice while voice is off. */
  readonly shown: <S extends string>(picked: S) => S | 'home';
  /** Opens Send for this user, once the heard words are in the hand-off. */
  readonly openSend: () => void;
  /** Opens Swap for this user, once the heard words are in the hand-off. */
  readonly openSwap: () => void;
}

/** How the signed-in view records the section a user picked. */
export type ChooseSection = (chosen: {
  readonly userId: string;
  readonly section: 'send' | 'swap';
}) => void;

export function useVoiceEntry(userId: string | null, choose: ChooseSection): VoiceEntry {
  const [shown, setShown] = useState<{ owner: string; status: VoiceStatus | null } | null>(null);
  useEffect(() => {
    if (userId === null) return;
    const controller = new AbortController();
    void fetchVoiceStatus(controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      setShown({ owner: userId, status: outcome.kind === 'ok' ? outcome.value : null });
    });
    return () => {
      controller.abort();
    };
  }, [userId]);
  // One hand-off per user: the next sign-in starts empty.
  const handoff = useMemo(() => createCommandHandoff(userId), [userId]);
  const status = shown !== null && shown.owner === userId ? shown.status : null;
  return {
    status,
    handoff,
    shown: (picked) => (picked === 'voice' && status === null ? 'home' : picked),
    openSend: () => {
      if (userId !== null) choose({ userId, section: 'send' });
    },
    openSwap: () => {
      if (userId !== null) choose({ userId, section: 'swap' });
    },
  };
}

function VoiceLoading() {
  const t = useTranslations('Auth');
  return (
    <p role="status" className="mt-4 text-muted-foreground">
      {t('loading')}
    </p>
  );
}

/** What the section shows when its code didn't arrive: typing in Send still works. */
function VoiceUnreachable() {
  const t = useTranslations('Voice');
  return (
    <p role="alert" className="mt-4">
      {t('failed.unavailable')}
    </p>
  );
}

/** The voice section, loaded only when the user opens it. */
const VoiceSection = lazy(() =>
  import('./voice-section').then(
    (module) => ({ default: module.VoiceSection }),
    () => ({ default: VoiceUnreachable }),
  ),
);

/** The voice section, while the server says voice is on; nothing otherwise. */
export function VoiceSectionEntry({
  voice,
  userId,
  wallet,
}: {
  readonly voice: VoiceEntry;
  readonly userId: string;
  readonly wallet: string | null;
}) {
  if (voice.status === null || wallet === null) return null;
  return (
    <Suspense fallback={<VoiceLoading />}>
      <VoiceSection
        state={voice.status.state}
        place={{
          userId,
          wallet,
          handoff: voice.handoff,
          openSend: voice.openSend,
          openSwap: voice.openSwap,
        }}
      />
    </Suspense>
  );
}
