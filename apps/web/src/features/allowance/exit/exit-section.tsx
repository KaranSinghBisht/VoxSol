'use client';

import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type RefObject } from 'react';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { ExitBlocks } from './exit-block';
import { CorruptLine, StatusList, UnfinishedList, wantsRetry } from './exit-lines';
import { ExitSheet } from './exit-sheet';
import type { ExitMachine } from './exit-state';
import type { ExitButton, ExitScreen } from './exit-view';
import { useExitScreen } from './use-exit';

export function ExitSection({
  userId,
  wallet,
}: {
  readonly userId: string;
  readonly wallet: string;
}) {
  const { machine, screen } = useExitScreen(userId, wallet);
  const heading = useRef<HTMLHeadingElement>(null);
  useReturnFocus(screen, heading);
  const t = useTranslations('Allowance.exit');
  if (machine === null || screen.kind === 'blank') return null;
  if (screen.kind === 'looking') return <p role="status">{t('looking')}</p>;
  if (screen.kind === 'unavailable') {
    return (
      <Unavailable
        retry={() => {
          machine.retry();
        }}
      />
    );
  }
  return <Shown screen={screen} machine={machine} heading={heading} />;
}

function Unavailable({ retry }: { readonly retry: () => void }) {
  const t = useTranslations('Allowance.exit');
  return (
    <section className={CARD}>
      <p role="alert">{t('scanFailed')}</p>
      <button type="button" className={SECONDARY_BUTTON} onClick={retry}>
        {t('checkAgain')}
      </button>
    </section>
  );
}

function useReturnFocus(screen: ExitScreen, heading: RefObject<HTMLHeadingElement | null>): void {
  const hadSheet = useRef(false);
  useEffect(() => {
    const open = screen.kind === 'shown' && screen.sheet !== null;
    if (open) {
      hadSheet.current = true;
      return;
    }
    if (!hadSheet.current) return;
    hadSheet.current = false;
    if (screen.kind !== 'shown' || screen.statuses.length === 0) heading.current?.focus();
  }, [screen, heading]);
}

function Shown({
  screen,
  machine,
  heading,
}: {
  readonly screen: Extract<ExitScreen, { kind: 'shown' }>;
  readonly machine: ExitMachine;
  readonly heading: RefObject<HTMLHeadingElement | null>;
}) {
  const begin = (config: Address, ask: ExitButton) => {
    machine.begin(config, ask);
  };
  return (
    <section className={`${CARD} gap-4`}>
      {screen.corrupt ? <CorruptLine /> : null}
      <UnfinishedList rows={screen.unfinished} />
      <StatusList statuses={screen.statuses} />
      <FollowUp screen={screen} machine={machine} />
      <KeyRetry screen={screen} machine={machine} />
      <FloatHome screen={screen} machine={machine} />
      {screen.sheet === null ? null : (
        <ExitSheet
          sheet={screen.sheet}
          onConfirm={() => {
            machine.confirm();
          }}
          onCancel={() => {
            machine.back();
          }}
          onChoose={(choices) => {
            machine.choose(choices);
          }}
        />
      )}
      <ExitBlocks
        blocks={screen.blocks}
        enabled={screen.actionsEnabled}
        headingRef={heading}
        onBegin={begin}
        onRetry={() => {
          machine.retry();
        }}
      />
    </section>
  );
}

function FollowUp({
  screen,
  machine,
}: {
  readonly screen: Extract<ExitScreen, { kind: 'shown' }>;
  readonly machine: ExitMachine;
}) {
  const t = useTranslations('Allowance.exit');
  if (screen.resume) {
    return (
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={SECONDARY_BUTTON}
          onClick={() => {
            machine.retry();
          }}
        >
          {t('checkAgain')}
        </button>
        <button
          type="button"
          className={SECONDARY_BUTTON}
          onClick={() => {
            machine.resend();
          }}
        >
          {t('sendAgain')}
        </button>
      </div>
    );
  }
  if (!screen.actionsEnabled || !wantsRetry(screen.statuses)) return null;
  return (
    <button
      type="button"
      className={SECONDARY_BUTTON}
      onClick={() => {
        machine.retry();
      }}
    >
      {t('tryAgain')}
    </button>
  );
}

function KeyRetry({
  screen,
  machine,
}: {
  readonly screen: Extract<ExitScreen, { kind: 'shown' }>;
  readonly machine: ExitMachine;
}) {
  const t = useTranslations('Allowance.exit');
  const left = screen.statuses.some(
    (status) => status.key === 'keyNotRemoved' || status.key === 'keyMayRemain',
  );
  if (!left || !screen.actionsEnabled) return null;
  return (
    <button
      type="button"
      className={SECONDARY_BUTTON}
      onClick={() => {
        machine.removeKey();
      }}
    >
      {t('removeKeyAgain')}
    </button>
  );
}

function FloatHome({
  screen,
  machine,
}: {
  readonly screen: Extract<ExitScreen, { kind: 'shown' }>;
  readonly machine: ExitMachine;
}) {
  const t = useTranslations('Allowance.exit');
  const stayed = screen.statuses.some((status) => status.key === 'floatStayed');
  if (!stayed || !screen.actionsEnabled) return null;
  return (
    <button
      type="button"
      className={SECONDARY_BUTTON}
      onClick={() => {
        machine.bringFloat();
      }}
    >
      {t('bringFloatHome')}
    </button>
  );
}
