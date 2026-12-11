'use client';

import type { User } from '@privy-io/react-auth';
import { useExportWallet } from '@privy-io/react-auth/solana';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { PrivyGuide } from '@/features/auth/privy-guide';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { keyExportOffer } from './key-export-offer';

/**
 * The way out of VoxSol: Privy's own export for the embedded Solana wallet.
 * The three sentences come before the button. This row is not one of the
 * three recovery items, so it does not change the checklist's count.
 */
export function KeyExportItem({ user }: { readonly user: User }) {
  const t = useTranslations('Safety');
  const address = findEmbeddedSolanaWallet(user)?.address ?? null;
  const offer = keyExportOffer(address, user);

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <h3 className="font-medium">{t('keyTitle')}</h3>
      <p className="text-sm text-muted-foreground">{t('keyIsTheWallet')}</p>
      <p className="text-sm text-muted-foreground">{t('keyNeverSeen')}</p>
      <p className="text-sm text-muted-foreground">{t('keyWhenNeeded')}</p>
      {offer === 'needs-mfa' && <p className="text-sm">{t('keyNeedsFactor')}</p>}
      {offer === 'no-wallet' && <p className="text-sm">{t('keyNoWallet')}</p>}
      {offer === 'ready' && address !== null && <KeyExportButton address={address} />}
    </div>
  );
}

/**
 * Opens Privy's export modal for this address only. Privy 3.52.1 asks for the
 * passkey or authenticator itself on the connecting screen (`verifyMfa` with
 * the MFA flag forced on, unless the app is on enterprise POLICY_BASED mode,
 * which this one is not), so we do not call `promptMfa` again. The promise
 * resolves with nothing: the key stays in Privy's frame and never arrives here.
 */
function KeyExportButton({ address }: { readonly address: string }) {
  const t = useTranslations('Safety');
  const { exportWallet } = useExportWallet();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const open = () => {
    setFailed(false);
    setPending(true);
    exportWallet({ address }).then(
      () => {
        setPending(false);
      },
      () => {
        setPending(false);
        setFailed(true);
      },
    );
  };

  return (
    <>
      <PrivyGuide screen="export">
        {(describedBy) => (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} self-start`}
            aria-describedby={describedBy}
            disabled={pending}
            onClick={open}
          >
            {t('keyShow')}
          </button>
        )}
      </PrivyGuide>
      {failed && <p role="alert">{t('actionFailed')}</p>}
    </>
  );
}
