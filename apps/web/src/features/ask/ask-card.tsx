'use client';

import { isAddress, type Address } from '@solana/kit';
import { MAX_COMMAND_LENGTH } from '@voxsol/commands';
import type { DecimalString } from '@/features/portfolio/holdings';
import type { TokenSymbol } from '@voxsol/intents';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { formatMoney } from '@/features/portfolio/currencies';
import { formatTokenAmount } from '@/features/portfolio/display';
import {
  portfolioServerSnapshot,
  portfolioSnapshot,
  subscribePortfolio,
} from '@/features/portfolio/loaded-holdings';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import type { PayableContact } from '@/features/send/command';
import { CARD, FIELD, PRIMARY_BUTTON } from '@/ui/styles';
import { AskAction } from './ask-action';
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
 * voice and answers a price or a balance from the portfolio already loaded.
 * A payment or a swap is done from here: the AI allowance's checked sheet
 * opens in the card when the allowance can pay, and one tap approves it;
 * otherwise "Pay from my main wallet" hands the words to Send or Swap, which
 * start the check for the passkey. Nothing moves without that tap.
 * The card does not look at whether voice is switched on.
 */
export function AskCard(props: AskCardProps) {
  if (!isAddress(props.wallet)) {
    return <AskBox {...props} contacts={[]} names={[]} namesReady={false} loading={false} />;
  }
  return <AskWithBook {...props} wallet={props.wallet} />;
}

function AskWithBook(props: AskCardProps & { readonly wallet: Address }) {
  const { view } = useAddressBook(props.userId, props.wallet);
  const namesReady = view.state === 'verified' && view.book.status === 'usable';
  const contacts = namesReady ? view.book.entries.filter((entry) => entry.setAside === null) : [];
  const names = namesReady ? payableNames(view.book.entries) : [];
  return (
    <AskBox
      {...props}
      contacts={contacts}
      names={names}
      namesReady={namesReady}
      loading={view.state === 'loading'}
    />
  );
}

interface AskBoxProps extends AskCardProps {
  readonly contacts: readonly PayableContact[];
  readonly names: readonly string[];
  readonly namesReady: boolean;
  readonly loading: boolean;
}

function AskBox(props: AskBoxProps) {
  const { contacts, names, namesReady, loading, handoff, openSend, openSwap } = props;
  const t = useTranslations('Ask');
  const titleId = useId();
  const [text, setText] = useState('');
  const [reading, setReading] = useState<AskReading | null>(null);
  // Each Ask is a new answer, so the allowance's offer starts afresh.
  const [asks, setAsks] = useState(0);
  const handOff = (start: boolean) => {
    handWords(reading, text, start, { handoff, openSend, openSwap });
  };
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-xl font-bold">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <AskForm
        text={text}
        onText={(next) => {
          setText(next);
          setReading(null);
        }}
        onRead={() => {
          setReading(readAsk(text, { contacts: [...names] }, namesReady));
          setAsks((n) => n + 1);
        }}
      />
      {reading !== null && (
        <AskResult reading={reading} loading={loading}>
          {doable(reading) && (
            <AskAction
              key={asks}
              userId={props.userId}
              wallet={props.wallet}
              text={text}
              target={reading.target}
              contacts={contacts}
              onMain={() => {
                handOff(true);
              }}
              onOpen={() => {
                handOff(false);
              }}
            />
          )}
        </AskResult>
      )}
    </section>
  );
}

/** The words go to Send or Swap as typed; that screen reads them again. */
function handWords(
  reading: AskReading | null,
  text: string,
  start: boolean,
  to: Pick<AskCardProps, 'handoff' | 'openSend' | 'openSwap'>,
): void {
  const hand = reading === null ? null : handoffOf(reading.target, text);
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
      className="flex gap-2"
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
        className={`${FIELD} min-w-0`}
        placeholder={t('placeholder')}
        maxLength={MAX_COMMAND_LENGTH}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          onText(event.target.value);
        }}
      />
      <button type="submit" className={PRIMARY_BUTTON}>
        {t('read')}
      </button>
    </form>
  );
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
