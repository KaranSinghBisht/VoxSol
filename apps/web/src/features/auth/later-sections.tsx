'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ComponentProps } from 'react';
import { scanOnPortfolio } from '@/features/allowance/exit/when-ready';
import {
  portfolioSnapshot,
  subscribePortfolio,
  type PortfolioSnapshot,
} from '@/features/portfolio/loaded-holdings';
import { fetchVoiceAhead } from '@/features/voice/voice-entry';
import { later, type WaitingProps } from '@/ui/later';
import { sparesData, whenIdle } from '@/ui/when-idle';
import { RetryNotice } from './retry-notice';

/** What a section shows until its code is here. */
function SectionWaiting({ state, onRetry }: WaitingProps) {
  const t = useTranslations('Auth');
  if (state === 'loading') {
    return (
      <p role="status" className="mt-4 text-muted-foreground">
        {t('loading')}
      </p>
    );
  }
  return (
    <RetryNotice
      message={t('serverError')}
      retryingMessage={t('loading')}
      retrying={state === 'retrying'}
      onRetry={onRetry}
    />
  );
}

/** Sending: its parser, checker and screens stay out of the signed-in view's first download. */
const send = later(
  () => import('@/features/send/send-section').then((module) => module.SendSection),
  SectionWaiting,
);
export const SendSection = send.Screen;

/** Swapping, like sending. */
const swap = later(
  () => import('@/features/swap/swap-section').then((module) => module.SwapSection),
  SectionWaiting,
);
export const SwapSection = swap.Screen;

/** Nothing while it loads: a wallet with no allowance would see a line come and go. */
function ExitWaiting(props: WaitingProps) {
  return props.state === 'loading' ? null : <SectionWaiting {...props} />;
}

const exit = later(
  () => import('@/features/allowance/exit/exit-section').then((module) => module.ExitSection),
  ExitWaiting,
);

/** The way out of an allowance, loaded after the portfolio has settled. */
export function ExitSection(props: ComponentProps<typeof exit.Screen>) {
  return usePortfolioSettled() ? <exit.Screen {...props} /> : null;
}

/**
 * Whether the portfolio card has its answer. Whoever asks is mounted after
 * that card, so its first word, that it is loading, has passed. The card
 * speaks on every render, so only the yes is kept: drawing again for each
 * word would make the card speak again, without end.
 */
function usePortfolioSettled(): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const hear = (event: PortfolioSnapshot | null) => {
      if (scanOnPortfolio(portfolioSnapshot(), event)) setSettled(true);
    };
    hear(null);
    return subscribePortfolio(() => {
      hear(portfolioSnapshot());
    });
  }, []);
  return settled;
}

/**
 * Fetches Send, Swap and, where it is on, Talk once the balances are on
 * screen and the page is idle, so opening one shows it at once: 130 KB for
 * the three, and nothing for someone who asked to save data.
 */
export function useSectionsAhead(voiceOn: boolean): void {
  const settled = usePortfolioSettled();
  useEffect(() => {
    if (!settled || sparesData()) return undefined;
    return whenIdle(() => {
      send.ahead();
      swap.ahead();
      if (voiceOn) fetchVoiceAhead();
    }, 4000);
  }, [settled, voiceOn]);
}
