'use client';

import { isAddress, type Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { CARD, PRIMARY_BUTTON, TEXT_BUTTON } from '@/ui/styles';
import type { BookForMatch } from './book-match';
import type { InboxContextValue } from './inbox-context';
import { useInbox } from './inbox-provider';
import { inboxCardShows, shownRows, type LiveRequest } from './inbox-rows';
import type { InboxRequestBody } from './inbox-schema';
import { homePause } from './pause-copy';
import { askFields, namesWho, rowCopy, whoOf, type RowCopy } from './row-words';
import type { WaitPhrase } from './countdown';

interface CardProps {
  readonly wallet: string | null;
  readonly openSend: () => void;
  readonly openSwap: () => void;
}

/** Claude's asks, under the balance. Nothing here starts a payment. */
export function InboxCard(props: CardProps) {
  const inbox = useInbox();
  if (inbox === null || !inboxCardShows(inbox.inbox, inbox.now)) return null;
  const rows = shownRows(inbox.inbox, inbox.now);
  if (inbox.userId !== null && isSendWallet(rows, props.wallet)) {
    return (
      <InboxWithBook
        inbox={inbox}
        wallet={props.wallet}
        openSend={props.openSend}
        openSwap={props.openSwap}
      />
    );
  }
  return (
    <InboxList
      inbox={inbox}
      book={{ state: 'loading' }}
      openSend={props.openSend}
      openSwap={props.openSwap}
    />
  );
}

function isSendWallet(rows: readonly LiveRequest[], wallet: string | null): wallet is Address {
  return wallet !== null && isAddress(wallet) && rows.some((row) => row.request.kind === 'send');
}

function InboxWithBook(
  props: CardProps & { readonly inbox: InboxContextValue; readonly wallet: Address },
) {
  const { view } = useAddressBook(props.inbox.userId ?? '', props.wallet);
  return (
    <InboxList
      inbox={props.inbox}
      book={view}
      openSend={props.openSend}
      openSwap={props.openSwap}
    />
  );
}

function InboxList({
  inbox,
  book,
  openSend,
  openSwap,
}: {
  readonly inbox: InboxContextValue;
  readonly book: BookForMatch;
  readonly openSend: () => void;
  readonly openSwap: () => void;
}) {
  const t = useTranslations('AgentRequests');
  const titleId = useId();
  const pause = homePause(inbox.inbox.paused);
  return (
    <section aria-labelledby={titleId} className={CARD}>
      {pause === null ? (
        <h2 id={titleId} className="wide text-2xl leading-snug">
          {t('label')}
        </h2>
      ) : (
        <HomePause
          id={titleId}
          label={t(pause)}
          working={inbox.pauseWorking}
          onTurnOn={() => {
            inbox.turnPause('resume');
          }}
        />
      )}
      <RequestRows inbox={inbox} book={book} openSend={openSend} openSwap={openSwap} />
      {inbox.session.pending !== null && (
        <ReplaceQuestion
          onYes={() => {
            confirmReplace(inbox, openSend, openSwap);
          }}
          onNo={() => {
            inbox.apply({ type: 'keep-mine' });
          }}
        />
      )}
    </section>
  );
}

function RequestRows({
  inbox,
  book,
  openSend,
  openSwap,
}: {
  readonly inbox: InboxContextValue;
  readonly book: BookForMatch;
  readonly openSend: () => void;
  readonly openSwap: () => void;
}) {
  const rows = shownRows(inbox.inbox, inbox.now);
  if (rows.length === 0) return null;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <AskRow
          key={row.request.id}
          row={row}
          book={book}
          receivedAt={row.receivedAt}
          now={inbox.now}
          onReview={() => {
            openReview(inbox, row.request, book, openSend, openSwap);
          }}
          onDecline={() => {
            inbox.decline(row.request.id);
          }}
        />
      ))}
    </ul>
  );
}

/** In place of the title: turning requests off also ends the ones that were waiting. */
function HomePause({
  id,
  label,
  working,
  onTurnOn,
}: {
  readonly id: string;
  readonly label: string;
  readonly working: boolean;
  readonly onTurnOn: () => void;
}) {
  const t = useTranslations('AgentRequests');
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span id={id}>{label}</span>
      <button type="button" className={TEXT_BUTTON} disabled={working} onClick={onTurnOn}>
        {t('turnOn')}
      </button>
    </p>
  );
}

function ReplaceQuestion({
  onYes,
  onNo,
}: {
  readonly onYes: () => void;
  readonly onNo: () => void;
}) {
  const t = useTranslations('AgentRequests');
  const id = useId();
  return (
    <div role="alertdialog" aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <p id={id}>{t('replaceBody')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY_BUTTON} onClick={onYes}>
          {t('replaceYes')}
        </button>
        <button type="button" className={TEXT_BUTTON} onClick={onNo}>
          {t('replaceNo')}
        </button>
      </div>
    </div>
  );
}

function openReview(
  inbox: InboxContextValue,
  request: InboxRequestBody,
  book: BookForMatch,
  openSend: () => void,
  openSwap: () => void,
): void {
  if (inbox.userId === null) return;
  const fields = askFields(request, book);
  if (fields === null) return;
  const step = inbox.apply({
    type: 'review',
    userId: inbox.userId,
    requestId: request.id,
    who: whoOf(request.clientName),
    fields,
  });
  if (!step.opened) return;
  if (fields.kind === 'send') openSend();
  else openSwap();
}

function confirmReplace(
  inbox: InboxContextValue,
  openSend: () => void,
  openSwap: () => void,
): void {
  const pending = inbox.session.pending;
  const step = inbox.apply({ type: 'confirm-replace' });
  if (!step.opened || pending === null) return;
  if (pending.fields.kind === 'send') openSend();
  else openSwap();
}

function AskRow({
  row,
  book,
  receivedAt,
  now,
  onReview,
  onDecline,
}: {
  readonly row: LiveRequest;
  readonly book: BookForMatch;
  readonly receivedAt: number;
  readonly now: number;
  readonly onReview: () => void;
  readonly onDecline: () => void;
}) {
  const t = useTranslations('AgentRequests');
  const id = useId();
  const copy = rowCopy(row.request, book, receivedAt, now);
  if (copy === null) return null;
  const named = namesWho(copy.line.key);
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
      <p id={id} className="font-bold">
        <AskHeadline copy={copy} />
      </p>
      {named && <p>{t(copy.who === 'claude' ? 'whoClaude' : 'whoApp')}</p>}
      <p>
        {t('reassurance')} <WaitText wait={copy.wait} />
      </p>
      <AskButtons about={id} review={copy.review} onReview={onReview} onDecline={onDecline} />
      {row.declineError && (
        <p role="alert" className="text-sm">
          {t('declineFailed')}
        </p>
      )}
    </li>
  );
}

/** Several can wait at once: each button is read out with the request it answers. */
function AskButtons({
  about,
  review,
  onReview,
  onDecline,
}: {
  /** The id of the request's own line. */
  readonly about: string;
  readonly review: boolean;
  readonly onReview: () => void;
  readonly onDecline: () => void;
}) {
  const t = useTranslations('AgentRequests');
  const answers = (button: string) => ({
    id: `${about}-${button}`,
    'aria-labelledby': `${about}-${button} ${about}`,
  });
  return (
    <div className="flex flex-wrap gap-2">
      {review && (
        <button type="button" className={PRIMARY_BUTTON} onClick={onReview} {...answers('review')}>
          {t('review')}
        </button>
      )}
      <button type="button" className={TEXT_BUTTON} onClick={onDecline} {...answers('decline')}>
        {t('decline')}
      </button>
    </div>
  );
}

function AskHeadline({ copy }: { readonly copy: RowCopy }) {
  const t = useTranslations('AgentRequests');
  const line = copy.line;
  if (
    line.key === 'notInBook' ||
    line.key === 'unreadable' ||
    line.key === 'bookPending' ||
    line.key === 'solInMoney'
  ) {
    return t(line.key);
  }
  const who = t(copy.who === 'claude' ? 'whoClaude' : 'whoApp');
  if (line.key === 'swapToken')
    return t('swapToken', { who, amount: line.amount, from: line.from, to: line.to });
  if (line.key === 'swapMoney') {
    return t('swapMoney', {
      who,
      symbol: line.symbol,
      amount: line.amount,
      from: line.from,
      to: line.to,
    });
  }
  if (line.key === 'sendToken')
    return t('sendToken', { who, amount: line.amount, token: line.token, name: line.name });
  return t('sendMoney', {
    who,
    symbol: line.symbol,
    amount: line.amount,
    token: line.token,
    name: line.name,
  });
}

function WaitText({ wait }: { readonly wait: WaitPhrase }) {
  const t = useTranslations('AgentRequests');
  if (wait.key === 'waitsMinutes') return t('waitsMinutes', { count: wait.count });
  return t(wait.key);
}
