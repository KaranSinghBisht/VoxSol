'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useSyncExternalStore, type ReactNode } from 'react';
import { formatMoney } from '@/features/portfolio/currencies';
import { formatTokenAmount } from '@/features/portfolio/display';
import {
  portfolioServerSnapshot,
  portfolioSnapshot,
  subscribePortfolio,
} from '@/features/portfolio/loaded-holdings';
import type { PayableContact } from '@/features/send/command';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { TokenLogo } from '@/ui/token-logo';
import { AskAction } from './ask-action';
import { DidYouMean } from './did-you-mean';
import { handoffOf, type AskReading } from './read-ask';
import { spotAnswer, type BalanceLine, type SpotAnswer } from './spot-answer';
import type { Asking } from './use-ask';

/** Whose words, and where a main-wallet payment or swap goes. Home and Voice both have these. */
export interface AskPlace {
  readonly userId: string;
  readonly wallet: string;
  readonly handoff: CommandHandoff;
  readonly openSend: () => void;
  readonly openSwap: () => void;
}

/** The place, with the contacts verified in this browser. */
export interface AskOutcomeProps extends AskPlace {
  readonly contacts: readonly PayableContact[];
  readonly loading: boolean;
}

/** What came of the words so far: the model reading, its question, or the answer. Typed or spoken. */
export function AskOutcome({ asking, ...props }: AskOutcomeProps & { readonly asking: Asking }) {
  const t = useTranslations('Ask');
  const { state } = asking;
  if (state.phase === 'idle') return null;
  if (state.phase === 'thinking') return <p role="status">{t('thinking')}</p>;
  if (state.phase === 'confirm') {
    return (
      <DidYouMean
        reading={state.suggestion.reading}
        onYes={() => {
          asking.accept(state.suggestion.command);
        }}
        onNo={asking.reject}
      />
    );
  }
  return <Answered key={asking.asks} {...props} text={asking.text} reading={state.reading} />;
}

/** What the words came to, and the payment or swap itself when that is what they ask for. */
function Answered({
  text,
  reading,
  ...props
}: AskOutcomeProps & { readonly text: string; readonly reading: AskReading }) {
  const handOff = (start: boolean) => {
    handWords(reading, text, start, props);
  };
  return (
    <AskResult reading={reading} loading={props.loading}>
      {doable(reading) && (
        <AskAction
          userId={props.userId}
          wallet={props.wallet}
          text={text}
          target={reading.target}
          contacts={props.contacts}
          onMain={() => {
            handOff(true);
          }}
          onOpen={() => {
            handOff(false);
          }}
        />
      )}
    </AskResult>
  );
}

/** The words go to Send or Swap as typed; that screen reads them again. */
function handWords(
  reading: AskReading,
  text: string,
  start: boolean,
  to: Pick<AskPlace, 'handoff' | 'openSend' | 'openSwap'>,
): void {
  const hand = handoffOf(reading.target, text);
  if (hand === null) return;
  to.handoff.put(hand.target, hand.text, start);
  if (hand.target === 'send') to.openSend();
  else to.openSwap();
}

/** A payment or a swap the parser understood, with names that were ready to check. */
function doable(
  reading: AskReading,
): reading is AskReading & { readonly target: NonNullable<AskReading['target']> } {
  return reading.target !== null && !reading.namesPending && reading.words.key !== 'unknown';
}

function AskResult({
  reading,
  loading,
  children,
}: {
  readonly reading: AskReading;
  readonly loading: boolean;
  readonly children: ReactNode;
}) {
  const loaded = useSyncExternalStore(
    subscribePortfolio,
    portfolioSnapshot,
    portfolioServerSnapshot,
  );
  const spot = spotAnswer(reading.intent, loaded);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2" role="status">
        <UnderstoodLine reading={reading} loading={loading} />
        <SpotLines spot={spot} />
      </div>
      {children}
    </div>
  );
}

function UnderstoodLine({
  reading,
  loading,
}: {
  readonly reading: AskReading;
  readonly loading: boolean;
}) {
  const t = useTranslations('Ask');
  const tVoice = useTranslations('Voice');
  const reasons = useTranslations('UnknownReason');
  if (reading.namesPending) return <p>{t(loading ? 'namesLoading' : 'namesUnavailable')}</p>;
  const { words } = reading;
  if (words.key === 'unknown') return <p>{reasons(words.reason)}</p>;
  return <p>{tVoice(words.key, { ...words.values })}</p>;
}

function SpotLines({ spot }: { readonly spot: SpotAnswer }) {
  const t = useTranslations('Ask');
  const locale = useLocale();
  if (spot.kind === 'none') return null;
  if (spot.kind === 'not-loaded') return <p>{t('portfolioNotLoaded')}</p>;
  if (spot.kind === 'balance') return <BalanceLines lines={spot.lines} />;
  if (spot.price === null) return <p>{t('priceMissing', { symbol: spot.symbol })}</p>;
  return (
    <p className="flex items-center gap-3">
      <TokenLogo symbol={spot.symbol} />
      <span className="wide text-3xl leading-snug">
        {formatMoney(spot.price, spot.currency, locale)}
      </span>
    </p>
  );
}

function BalanceLines({ lines }: { readonly lines: readonly BalanceLine[] }) {
  const t = useTranslations('Ask');
  const locale = useLocale();
  return (
    <ul className="flex flex-col divide-y divide-dashed divide-border">
      {lines.map((line) => (
        <li
          key={`${line.symbol} ${String(line.inAllowance)}`}
          className="flex items-center gap-3 py-2.5 text-lg font-semibold tabular-nums"
        >
          <TokenLogo symbol={line.symbol} className="size-8" />
          {t(line.inAllowance ? 'balanceInAllowance' : 'balanceLine', {
            amount: formatTokenAmount(line.amount, line.symbol, locale),
            symbol: line.symbol,
          })}
        </li>
      ))}
    </ul>
  );
}
