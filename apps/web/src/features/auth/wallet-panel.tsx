'use client';

import { useUser, type User } from '@privy-io/react-auth';
import { useCreateWallet } from '@privy-io/react-auth/solana';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { ExchangeSteps } from '@/features/receive/exchange-steps';
import { ReceiveBetaNote } from '@/features/receive/receive-beta-note';
import { ReceiveQr } from '@/features/receive/receive-qr';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { WalletAddress } from './wallet-address';
import { readWalletStatus, WALLET_DEADLINE_MS } from './wallet-status';

/**
 * The signed-in user's wallet with its receive details, or what is happening
 * while there is none: Privy still creating it, creation running late, or
 * only wallets VoxSol can't use. The last two offer a way forward.
 */
export function WalletPanel({ user }: { readonly user: User | null }) {
  const t = useTranslations('Auth');
  const deadlinePassed = useDeadlinePassed(WALLET_DEADLINE_MS);
  const status = readWalletStatus(user, deadlinePassed);

  switch (status.kind) {
    case 'ready':
      return (
        <>
          <ReceiveBetaNote user={user} />
          <WalletAddress address={status.wallet.address} />
          <ExchangeSteps address={status.wallet.address} />
          <ReceiveQr address={status.wallet.address} />
        </>
      );
    case 'creating':
      return <p role="status">{t('walletPending')}</p>;
    case 'slow':
    case 'unusable':
      return <MissingWallet slow={status.kind === 'slow'} />;
  }
}

/** False until `ms` after the first render, then true. */
function useDeadlinePassed(ms: number): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setPassed(true);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [ms]);
  return passed;
}

/**
 * "Check again" reloads the user from Privy, in case the wallet exists by
 * now. "Create my Solana wallet" asks Privy for one; Privy refuses if the
 * user already has a Solana wallet it could sign with, and the failure shows.
 */
function MissingWallet({ slow }: { readonly slow: boolean }) {
  const t = useTranslations('Auth');
  const { refreshUser } = useUser();
  const { createWallet } = useCreateWallet();
  const check = useAction(refreshUser);
  const create = useAction(() => createWallet());
  const busy = check.busy || create.busy;
  const message = slow ? t('walletSlow') : t('walletMissing');

  return (
    <div className="flex flex-col gap-3">
      <p role="status">{create.busy ? t('walletPending') : message}</p>
      <div className="flex flex-wrap gap-3">
        {slow && <ActionButton label={t('checkAgain')} busy={busy} onClick={check.run} />}
        <ActionButton label={t('createWallet')} busy={busy} onClick={create.run} />
      </div>
      {check.failed && <p role="alert">{t('serverError')}</p>}
      {create.failed && <p role="alert">{t('createFailed')}</p>}
    </div>
  );
}

interface Action {
  readonly busy: boolean;
  readonly failed: boolean;
  readonly run: () => void;
}

/** Runs `action` on a tap and tracks it: busy while it runs, failed if it rejects. */
function useAction(action: () => Promise<unknown>): Action {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const run = () => {
    setState('busy');
    action().then(
      () => {
        setState('idle');
      },
      () => {
        setState('failed');
      },
    );
  };
  return { busy: state === 'busy', failed: state === 'failed', run };
}

interface ActionButtonProps {
  readonly label: string;
  readonly busy: boolean;
  readonly onClick: () => void;
}

/** Stays mounted while busy (aria-disabled, not disabled), so keyboard focus stays on it. */
function ActionButton({ label, busy, onClick }: ActionButtonProps) {
  return (
    <button
      type="button"
      className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
      aria-disabled={busy}
      onClick={() => {
        if (!busy) onClick();
      }}
    >
      {label}
    </button>
  );
}
