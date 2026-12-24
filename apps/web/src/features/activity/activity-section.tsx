'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { RetryNotice } from '@/features/auth/retry-notice';
import { feesHome } from '@/features/allowance/fees-home';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { ActivityItem } from './activity-entry';
import type { ActivityList, ChainNotices } from './activity-list';
import { activityRows, knownContactsOf } from './activity-view';
import type { KnownContact } from './counterparty';
import { HiddenTransfers } from './hidden-transfers';
import { useActivity } from './use-activity';

/**
 * The signed-in user's activity: sends and swaps from VoxSol's ledger and
 * what arrived, read from the chain by VoxSol's server. Contacts are named
 * from the address book this browser verified, and the AI's leftover fee
 * money from this phone's own record; everything else is masked.
 * The section says the entries are the server's, and links each to a
 * public explorer to check.
 */
export function ActivitySection() {
  const { user } = usePrivy();
  const wallet = findEmbeddedSolanaWallet(user)?.address ?? null;
  if (user === null || wallet === null) return null;
  return <Activity userId={user.id} wallet={wallet as Address} />;
}

function Activity({ userId, wallet }: { readonly userId: string; readonly wallet: Address }) {
  const t = useTranslations('Activity');
  const titleId = useId();
  const { list, reload, more } = useActivity(userId);
  const { view } = useAddressBook(userId, wallet);
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="wide text-xl leading-snug">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <ActivityBody list={list} book={knownContactsOf(view)} reload={reload} more={more} />
    </section>
  );
}

interface BodyProps {
  readonly list: ActivityList;
  readonly book: readonly KnownContact[] | null;
  readonly reload: () => void;
  readonly more: () => void;
}

/** The section under its heading, for whatever the list has come to. */
export function ActivityBody({ list, book, reload, more }: BodyProps) {
  const t = useTranslations('Activity');
  switch (list.phase) {
    case 'loading':
      return <p role="status">{t('loading')}</p>;
    case 'signed_out':
      // Reported to the session panel, which offers "Sign in again" on Home.
      return null;
    case 'not_available':
      return <p role="status">{t('notAvailable')}</p>;
    case 'failed':
      return (
        <RetryNotice
          message={list.slowDown ? t('slowDown') : t('failed')}
          retryingMessage={t('loading')}
          retrying={false}
          onRetry={reload}
        />
      );
    case 'ready':
      return <Ready list={list} book={book} reload={reload} more={more} />;
  }
}

function Notices({ notices }: { readonly notices: ChainNotices }) {
  const t = useTranslations('Activity');
  return (
    <>
      {notices.unavailable && <p role="alert">{t('chain.unavailable')}</p>}
      {notices.cut && <p role="note">{t('chain.cut')}</p>}
      {notices.incomplete && <p role="note">{t('chain.incomplete')}</p>}
      {notices.otherTokensSkipped > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('otherTokens', { count: notices.otherTokensSkipped })}
        </p>
      )}
      {notices.unreadableSkipped > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('unreadable', { count: notices.unreadableSkipped })}
        </p>
      )}
    </>
  );
}

function Ready({
  list,
  book,
  reload,
  more,
}: BodyProps & { readonly list: Extract<ActivityList, { phase: 'ready' }> }) {
  const t = useTranslations('Activity');
  const { shown, hidden } = activityRows(list.entries, book, feesHome());
  return (
    <>
      <Notices notices={list.notices} />
      {list.entries.length === 0 && <p>{t(list.cursor === null ? 'empty' : 'noneSoFar')}</p>}
      {shown.length > 0 && (
        <ul className="flex flex-col gap-3">
          {shown.map((row) => (
            <ActivityItem key={row.entry.signature} row={row} />
          ))}
        </ul>
      )}
      <HiddenTransfers rows={hidden} />
      <div className="flex flex-wrap items-center gap-3">
        {list.cursor !== null && list.more !== 'expired' && (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
            aria-disabled={list.more === 'loading'}
            onClick={() => {
              if (list.more !== 'loading') more();
            }}
          >
            {list.more === 'loading' ? t('loadingMore') : t('more')}
          </button>
        )}
        <button type="button" className={SECONDARY_BUTTON} onClick={reload}>
          {t('refresh')}
        </button>
      </div>
      {list.more === 'failed' && <p role="alert">{t('moreFailed')}</p>}
      {list.more === 'expired' && <p role="status">{t('moreExpired')}</p>}
    </>
  );
}
