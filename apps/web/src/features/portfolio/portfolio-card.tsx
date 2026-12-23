'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { useSessionReports } from '@/features/auth/session-reports';
import { SECONDARY_BUTTON } from '@/ui/styles';
import type { CurrencyCode } from './currencies';
import { CurrencySelect } from './currency-select';
import { HoldingsView, TokenList } from './holdings-view';
import type { PortfolioProblem, PortfolioView } from './portfolio-view';
import { useSharedPortfolio } from './shared-portfolio';

/**
 * The signed-in user's balances, valued in the currency they choose. Renders
 * only once Privy is ready, the user is signed in and their embedded wallet
 * exists, and only while VoxSol's server hasn't refused the session; until
 * then, and after a refusal, the session panel says what is happening and
 * offers "Sign in again".
 */
export function PortfolioCard({ actions }: { readonly actions?: ReactNode }) {
  const { ready, authenticated, user } = usePrivy();
  const { refusedUserId } = useSessionReports();
  const wallet = findEmbeddedSolanaWallet(user);
  if (!ready || !authenticated || user === null || wallet === null) return null;
  if (refusedUserId === user.id) return null;
  return <Portfolio userId={user.id} address={wallet.address} actions={actions} />;
}

interface PortfolioProps {
  readonly userId: string;
  readonly address: string;
  readonly actions?: ReactNode;
}

function Portfolio({ userId, address, actions }: PortfolioProps) {
  const { view, refresh, currency, setCurrency } = useSharedPortfolio(userId, address);

  return (
    <PortfolioFrame
      currency={currency}
      onCurrency={setCurrency}
      actions={actions}
      list={
        (view.state === 'ready' || view.state === 'refreshing') && (
          <TokenList holdings={view.holdings} />
        )
      }
    >
      <PortfolioBody view={view} onRefresh={refresh} />
    </PortfolioFrame>
  );
}

interface PortfolioFrameProps {
  readonly currency: CurrencyCode;
  readonly onCurrency: (currency: CurrencyCode) => void;
  /** What the card holds: the total, or why it is missing. */
  readonly children: ReactNode;
  /** Under the total: Send, Swap, Add money. */
  readonly actions?: ReactNode;
  /** On the black panel below: a row per token. */
  readonly list: ReactNode;
}

/**
 * The wallet's card: the total on paper lit from one corner, the quick
 * actions under it, and the tokens on a black panel below.
 */
export function PortfolioFrame({
  currency,
  onCurrency,
  children,
  actions,
  list,
}: PortfolioFrameProps) {
  const t = useTranslations('Portfolio');
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col overflow-hidden rounded-xl">
      <div className="glow-card flex flex-col gap-6 p-5 lg:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={titleId} className="font-medium">
            {t('title')}
          </h2>
          <CurrencySelect value={currency} onChange={onCurrency} />
        </div>
        <div className="flex flex-col gap-4">{children}</div>
        {actions}
      </div>
      <div className="on-dark px-5 py-1 empty:hidden lg:px-7">{list}</div>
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
