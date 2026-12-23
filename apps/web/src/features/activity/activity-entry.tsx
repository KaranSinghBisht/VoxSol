'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  exactAmount,
  feeInSol,
  statusKey,
  storedValue,
  titleKey,
  whenText,
} from './activity-format';
import type { ActivityRow } from './activity-view';
import { AllowanceIcon, ReceiveIcon, SendIcon, SwapIcon } from '@/ui/icons';
import type { ActivityEntry, EntryKind } from './contract';
import type { CounterpartyLabel } from './counterparty';

/** A picture of which way the money went. Decoration: the words beside it say so. */
const KIND_ICONS: Readonly<Record<EntryKind, ReactNode>> = {
  send: <SendIcon />,
  outside: <SendIcon />,
  receive: <ReceiveIcon />,
  swap: <SwapIcon />,
  between_wallets: <AllowanceIcon />,
  allowance_send: <SendIcon />,
  allowance_swap: <SwapIcon />,
};

/**
 * Who is on the other side: a contact by the name in the verified book,
 * anyone else masked and marked as not a contact. No address here can be
 * copied, saved or sent to: Activity offers none of that.
 */
function Counterparty({
  entry,
  label,
}: {
  readonly entry: ActivityEntry;
  readonly label: CounterpartyLabel;
}) {
  const t = useTranslations('Activity');
  if (label.kind === 'none') {
    return entry.kind === 'receive' ? <p>{t('fromNobody')}</p> : null;
  }
  const way = entry.legs.some((leg) => leg.direction === 'out') ? 'to' : 'from';
  if (label.kind === 'contact') return <p>{t(`${way}Contact`, { name: label.name })}</p>;
  return (
    <>
      <p>{t(`${way}Unknown`, { masked: label.masked })}</p>
      {label.lookalikeOf !== null && (
        <p role="note" className="font-medium">
          {t('lookalike', { name: label.lookalikeOf })}
        </p>
      )}
    </>
  );
}

function Legs({ entry }: { readonly entry: ActivityEntry }) {
  const t = useTranslations('Activity');
  const locale = useLocale();
  return (
    <ul className="flex flex-col">
      {entry.legs.map((leg, index) => {
        const value = storedValue(leg, entry.currency, locale);
        const amount = `${exactAmount(leg, locale)} ${leg.token}`;
        return (
          <li key={`${leg.direction}-${leg.token}-${String(index)}`}>
            {t(leg.direction === 'out' ? 'out' : 'in', { amount })}
            {value !== null && (
              <span className="text-muted-foreground"> · {t('valueThen', { value })}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The explorer link, or, for a receive from outside the book, a plain
 * sentence saying why there is none: no signature, no fragment of one,
 * nothing that leads to the sender's address.
 */
function Explorer({ link }: { readonly link: string | null }) {
  const t = useTranslations('Activity');
  if (link === null) return <p className="text-sm text-muted-foreground">{t('noExplorer')}</p>;
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm underline">
      {t('explorer')}
    </a>
  );
}

/** One entry: what it was, with whom, how much exactly, how it ended, when, and where to check it. */
export function ActivityItem({ row }: { readonly row: ActivityRow }) {
  const t = useTranslations('Activity');
  const locale = useLocale();
  const { entry } = row;
  const fee = feeInSol(entry, locale);
  return (
    <li className="flex gap-4 border-t border-dashed border-border pt-4 first:border-t-0 first:pt-0">
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted [&_svg]:size-5"
      >
        {KIND_ICONS[entry.kind]}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-semibold">{t(`kind.${titleKey(entry)}`)}</p>
        <Counterparty entry={entry} label={row.counterparty} />
        <Legs entry={entry} />
        {fee !== null && <p className="text-sm text-muted-foreground">{t('fee', { fee })}</p>}
        <p>{t(`status.${statusKey(entry)}`)}</p>
        <p className="text-sm text-muted-foreground">
          {entry.at === null ? (
            t('timeUnknown')
          ) : (
            <time dateTime={entry.at}>{whenText(entry.at, locale)}</time>
          )}
        </p>
        <Explorer link={row.link} />
      </div>
    </li>
  );
}
