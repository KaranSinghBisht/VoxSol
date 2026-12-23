'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useEffect, useId } from 'react';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { useSessionReports } from '@/features/auth/session-reports';
import { ON_FIELD, SECONDARY_BUTTON } from '@/ui/styles';
import { VoiceLine } from '@/ui/voice-line';
import { CurrencySelect } from './currency-select';
import { HoldingsView, TokenList } from './holdings-view';
import { publishPortfolio, snapshotOf } from './loaded-holdings';
import { askAfterMoves } from './money-moved';
import type { PortfolioProblem, PortfolioView } from './portfolio-view';
import { useCurrency } from './use-currency';
import { usePortfolio } from './use-portfolio';

/**
 * The signed-in user's balances, valued in the currency they choose. Renders
 * only once Privy is ready, the user is signed in and their embedded wallet
 * exists, and only while VoxSol's server hasn't refused the session; until
 * then, and after a refusal, the session panel says what is happening and
 * offers "Sign in again".
 */
export function PortfolioCard() {
  const { ready, authenticated, user } = usePrivy();
  const { refusedUserId } = useSessionReports();
  const wallet = findEmbeddedSolanaWallet(user);
  if (!ready || !authenticated || user === null || wallet === null) return null;
  if (refusedUserId === user.id) return null;
  return <Portfolio userId={user.id} address={wallet.address} />;
}

function Portfolio({ userId, address }: { readonly userId: string; readonly address: string }) {
  const t = useTranslations('Portfolio');
  const titleId = useId();
  const [currency, setCurrency] = useCurrency();
  const { view, refresh } = usePortfolio(userId, address, currency);
  useEffect(() => askAfterMoves(refresh), [refresh]);
  useEffect(() => {
    publishPortfolio(snapshotOf(view));
  }, [view]);
  useEffect(
    () => () => {
      publishPortfolio({ status: 'pending' });
    },
    [],
  );

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h2 id={titleId} className="sr-only">
        {t('title')}
      </h2>
      <div className={`${ON_FIELD} pt-4 pb-6`}>
        <VoiceLine />
        <div className="flex flex-col gap-3">
          <PortfolioBody view={view} onRefresh={refresh} />
          <CurrencySelect value={currency} onChange={setCurrency} />
        </div>
      </div>
      {(view.state === 'ready' || view.state === 'refreshing') && (
        <TokenList holdings={view.holdings} />
      )}
    </section>
  );
}

function PortfolioBody({
  view,
  onRefresh,
}: {
  readonly view: PortfolioView;
  readonly onRefresh: () => void;
}) {
  const t = useTranslations('Portfolio');
  switch (view.state) {
    case 'loading':
      return (
        <p role="status" className="text-muted-foreground">
          {t('loading')}
        </p>
      );
    case 'signed-out':
      // The same answer is reported to the session panel, which then shows
      // "Sign in again", and PortfolioCard hides this card.
      return null;
    case 'failed':
    case 'retrying':
      return (
        <LoadFailed
          retrying={view.state === 'retrying'}
          problem={view.problem}
          onRetry={onRefresh}
        />
      );
    case 'ready':
    case 'refreshing':
      return (
        <HoldingsView
          holdings={view.holdings}
          updatedAt={view.updatedAt}
          refreshing={view.state === 'refreshing'}
          problem={view.problem}
          onRefresh={onRefresh}
        />
      );
  }
}

interface LoadFailedProps {
  readonly retrying: boolean;
  readonly problem: PortfolioProblem;
  readonly onRetry: () => void;
}

/**
 * The failure and its "Try again" button, which stays mounted while the
 * retry runs (aria-disabled, not disabled), so keyboard focus stays on it.
 */
function LoadFailed({ retrying, problem, onRetry }: LoadFailedProps) {
  const t = useTranslations('Portfolio');
  return (
    <div className="flex flex-wrap items-center gap-3">
      <FailureMessage retrying={retrying} problem={problem} />
      <button
        type="button"
        className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={retrying}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {t('retry')}
      </button>
    </div>
  );
}

function FailureMessage({ retrying, problem }: Omit<LoadFailedProps, 'onRetry'>) {
  const t = useTranslations('Portfolio');
  if (retrying) return <p role="status">{t('loading')}</p>;
  // Too many requests is no fault, only a pause: a status, not an alert.
  if (problem === 'slow-down') return <p role="status">{t('slowDown')}</p>;
  return <p role="alert">{t('error')}</p>;
}
