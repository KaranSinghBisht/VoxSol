'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { RetryNotice } from '@/features/auth/retry-notice';
import { useBrowserChain } from '@/features/chain/chain-provider';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { useCurrency } from '@/features/portfolio/use-currency';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import { CARD } from '@/ui/styles';
import { CommandBox } from './command-box';
import type { PayableContact } from './command';
import { SendForm } from './send-form';
import { SendProgress } from './send-progress';
import { canStart } from './send-steps';
import { useSendController } from './use-send-controller';

interface SendFlowProps {
  readonly wallet: Address;
  readonly bookChange: number;
  readonly contacts: readonly PayableContact[];
  readonly signer: Signer;
}

/** The form and the command box while a send can start, and the send's progress. */
function SendFlow({ wallet, bookChange, contacts, signer }: SendFlowProps) {
  const t = useTranslations('SigningFailure');
  const chain = useBrowserChain();
  const language = useLocale();
  const [currency] = useCurrency();
  const { controller, state } = useSendController({ wallet, bookChange, language, chain });
  const startable = canStart(state);
  return (
    <>
      {signer.status === 'no-mfa' && <p role="note">{t('mfa_not_enrolled')}</p>}
      <SendProgress
        state={state}
        controller={controller}
        onApprove={() => {
          controller.approve(signer.signCheckedTransaction);
        }}
      />
      {startable && <SendForm contacts={contacts} currency={currency} onSend={controller.start} />}
      {startable && <CommandBox contacts={contacts} onSend={controller.start} />}
    </>
  );
}

/** The contacts the user can pay, from the book verified in this browser, or why there are none. */
function SendWithBook({
  userId,
  signer,
}: {
  readonly userId: string;
  readonly signer: Signer & { readonly wallet: Address };
}) {
  const t = useTranslations('Send');
  const { view, reload } = useAddressBook(userId, signer.wallet);
  if (view.state !== 'verified') {
    if (view.state === 'failed') {
      return (
        <RetryNotice
          message={t('contactsFailed')}
          retryingMessage={t('loading')}
          retrying={false}
          onRetry={reload}
        />
      );
    }
    return <p role="status">{t(view.state === 'loading' ? 'loading' : 'notAvailable')}</p>;
  }
  const { book } = view;
  if (book.status === 'unusable') return <p role="alert">{t('unusableBook')}</p>;
  const payable = book.entries.filter((entry) => entry.setAside === null);
  if (payable.length === 0) return <p>{t('noContacts')}</p>;
  return (
    <SendFlow
      // A new book (or wallet) is a new controller: nothing carries over from the old one.
      key={`${signer.wallet} ${String(book.change)}`}
      wallet={signer.wallet}
      bookChange={book.change}
      contacts={payable}
      signer={signer}
    />
  );
}

/**
 * Send: to a contact from the address book verified in this browser, in
 * SOL, USDC or USDT, planned by the server, checked and previewed here,
 * approved with the passkey. Says plainly when sending isn't available yet
 * and on a browser that can't verify signatures.
 */
export function SendSection() {
  const t = useTranslations('Send');
  const titleId = useId();
  const { user } = usePrivy();
  const signer = useSigner();
  const wallet = signer.wallet;
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      {signer.status === 'unsupported' ? (
        <p role="alert">{t('cannotVerify')}</p>
      ) : (
        user !== null &&
        wallet !== null && <SendWithBook userId={user.id} signer={{ ...signer, wallet }} />
      )}
    </section>
  );
}
