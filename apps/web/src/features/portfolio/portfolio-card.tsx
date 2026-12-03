'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { SessionEnded } from '@/features/auth/session-ended';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { CurrencySelect } from './currency-select';
import { HoldingsView } from './holdings-view';
import { useCurrency } from './use-currency';
import { usePortfolio, type PortfolioView } from './use-portfolio';

interface PortfolioCardProps {
  /** Signs out, then opens Privy's login: for a session VoxSol's server refused. */
  readonly onSignInAgain: () => Promise<void>;
}

/**
 * The signed-in user's balances, valued in the currency they choose. Renders
 * only once Privy is ready, the user is signed in and their embedded wallet
 * exists; until then the session panel says what is happening.
 */
export function PortfolioCard({ onSignInAgain }: PortfolioCardProps) {
  const { ready, authenticated, user } = usePrivy();
  const wallet = findEmbeddedSolanaWallet(user);
  if (!ready || !authenticated || !wallet) return null;
  return <Portfolio address={wallet.address} onSignInAgain={onSignInAgain} />;
}

function Portfolio({ address, onSignInAgain }: PortfolioCardProps & { readonly address: string }) {
  const t = useTranslations('Portfolio');
  const titleId = useId();
  const [currency, setCurrency] = useCurrency();
  const { view, refresh } = usePortfolio(address, currency);

  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <PortfolioBody view={view} onRefresh={refresh} onSignInAgain={onSignInAgain} />
      {view.state !== 'signed-out' && <CurrencySelect value={currency} onChange={setCurrency} />}
    </section>
  );
}

function PortfolioBody({
  view,
  onRefresh,
  onSignInAgain,
}: PortfolioCardProps & {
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
      return <SessionEnded onSignInAgain={onSignInAgain} />;
    case 'failed':
    case 'retrying':
      return <LoadFailed retrying={view.state === 'retrying'} onRetry={onRefresh} />;
    case 'ready':
    case 'refreshing':
      return (
        <HoldingsView
          holdings={view.holdings}
          updatedAt={view.updatedAt}
          refreshing={view.state === 'refreshing'}
          onRefresh={onRefresh}
        />
      );
  }
}

/**
 * The failure and its "Try again" button, which stays mounted while the
 * retry runs (aria-disabled, not disabled), so keyboard focus stays on it.
 */
function LoadFailed({
  retrying,
  onRetry,
}: {
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('Portfolio');
  return (
    <div className="flex flex-wrap items-center gap-3">
      {retrying ? <p role="status">{t('loading')}</p> : <p role="alert">{t('error')}</p>}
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
