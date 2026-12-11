'use client';

import { isAddress, type Address } from '@solana/kit';
import { MAX_COMMAND_LENGTH } from '@voxsol/commands';
import type { DecimalString } from '@/features/portfolio/holdings';
import type { TokenSymbol } from '@voxsol/intents';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, useSyncExternalStore } from 'react';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { formatMoney } from '@/features/portfolio/currencies';
import { formatTokenAmount } from '@/features/portfolio/display';
import {
  portfolioServerSnapshot,
  portfolioSnapshot,
  subscribePortfolio,
  type PortfolioSnapshot,
} from '@/features/portfolio/loaded-holdings';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { handoffOf, payableNames, readAsk, type AskReading } from './read-ask';
import { spotAnswer, type SpotAnswer } from './spot-answer';

interface AskCardProps {
  readonly userId: string;
  readonly wallet: string;
  readonly handoff: CommandHandoff;
  readonly openSend: () => void;
  readonly openSwap: () => void;
}

/**
 * One typed box on the signed-in home. It reads with the same parser as
 * voice, answers a price or a balance from the portfolio already loaded,
 * and otherwise only hands the typed text to Send or Swap. Nothing moves here.
 * The card does not look at whether voice is switched on.
 */
export function AskCard(props: AskCardProps) {
  if (!isAddress(props.wallet)) {
    return <AskBox {...props} names={[]} namesReady={false} loading={false} />;
  }
  return <AskWithBook {...props} wallet={props.wallet} />;
}

function AskWithBook(props: AskCardProps & { readonly wallet: Address }) {
  const { view } = useAddressBook(props.userId, props.wallet);
  const namesReady = view.state === 'verified' && view.book.status === 'usable';
  const names = namesReady ? payableNames(view.book.entries) : [];
  return (
    <AskBox {...props} names={names} namesReady={namesReady} loading={view.state === 'loading'} />
  );
}

interface AskBoxProps extends AskCardProps {
  readonly names: readonly string[];
  readonly namesReady: boolean;
  readonly loading: boolean;
}

function AskBox({ names, namesReady, loading, handoff, openSend, openSwap }: AskBoxProps) {
  const t = useTranslations('Ask');
  const titleId = useId();
  const loaded = useSyncExternalStore(
    subscribePortfolio,
    portfolioSnapshot,
    portfolioServerSnapshot,
  );
  const [text, setText] = useState('');
  const [reading, setReading] = useState<AskReading | null>(null);
  const handOff = () => {
    const hand = reading === null ? null : handoffOf(reading.target, text);
    if (hand === null) return;
    handoff.put(hand.target, hand.text);
    if (hand.target === 'send') openSend();
    else openSwap();
  };

  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      <AskForm
        text={text}
        onText={(next) => {
          setText(next);
          setReading(null);
        }}
        onRead={() => {
          setReading(readAsk(text, { contacts: [...names] }, namesReady));
        }}
      />
      {reading !== null && (
        <AskResult reading={reading} loaded={loaded} loading={loading} onUse={handOff} />
      )}
    </section>
  );
}

function AskForm({
  text,
  onText,
  onRead,
}: {
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onRead: () => void;
}) {
  const t = useTranslations('Ask');
  const inputId = useId();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onRead();
      }}
    >
      <label className="sr-only" htmlFor={inputId}>
        {t('title')}
      </label>
      <input
        id={inputId}
        className="min-h-11 rounded-md border border-border bg-background px-3"
        placeholder={t('placeholder')}
        maxLength={MAX_COMMAND_LENGTH}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          onText(event.target.value);
        }}
      />
      <button type="submit" className={`${SECONDARY_BUTTON} self-start`}>
        {t('read')}
      </button>
    </form>
  );
}

function AskResult({
  reading,
  loaded,
  loading,
  onUse,
}: {
  readonly reading: AskReading;
  readonly loaded: PortfolioSnapshot;
  readonly loading: boolean;
  readonly onUse: () => void;
}) {
  const tVoice = useTranslations('Voice');
  const spot = spotAnswer(reading.intent, loaded);
  return (
    <div className="flex flex-col gap-2" role="status">
      <UnderstoodLine reading={reading} loading={loading} />
      <SpotLines spot={spot} />
      {reading.target !== null && (
        <button type="button" className={`${PRIMARY_BUTTON} self-start`} onClick={onUse}>
          {reading.target === 'send' ? tVoice('useInSend') : tVoice('useInSwap')}
        </button>
      )}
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
  return <p>{formatMoney(spot.price, spot.currency, locale)}</p>;
}

function BalanceLines({
  lines,
}: {
  readonly lines: readonly { readonly symbol: TokenSymbol; readonly amount: DecimalString }[];
}) {
  const t = useTranslations('Ask');
  const locale = useLocale();
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line) => (
        <li key={line.symbol}>
          {t('balanceLine', {
            amount: formatTokenAmount(line.amount, line.symbol, locale),
            symbol: line.symbol,
          })}
        </li>
      ))}
    </ul>
  );
}
