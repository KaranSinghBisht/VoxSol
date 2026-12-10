'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { RetryNotice } from '@/features/auth/retry-notice';
import { useBrowserChain } from '@/features/chain/chain-provider';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { useCurrency } from '@/features/portfolio/use-currency';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { CARD } from '@/ui/styles';
import type { SendChoice } from './approval';
import { CommandBox } from './command-box';
import { SendForm } from './send-form';
import { SendProgress } from './send-progress';
import type { SendController } from './send-controller';
import type { SendSlot } from './send-slot';
import { canStart } from './send-steps';
import { useSendController } from './use-send-controller';
import { WaitingOffer } from './waiting-offer';

interface SendStartProps {
  readonly userId: string;
  readonly wallet: Address;
  readonly controller: SendController;
  readonly handoff: CommandHandoff;
}

/**
 * The form and the command box, over the contacts the book verified in this
 * browser lets the user pay, or why there are none. The book's change
 * number and the page's language go with each start.
 */
function SendStart({ userId, wallet, controller, handoff }: SendStartProps) {
  const t = useTranslations('Send');
  const language = useLocale();
  const [currency] = useCurrency();
  const { view, reload } = useAddressBook(userId, wallet);
  // The heard words, read once (peek is pure) and cleared only after this
  // form has mounted, so a discarded render loses nothing.
  const [initialText] = useState(() => handoff.peek(userId, 'send') ?? '');
  useEffect(() => {
    handoff.clear(userId, 'send');
  }, [handoff, userId]);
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
  const start = (choice: SendChoice) => {
    controller.start(choice, { bookChange: book.change, language });
  };
  return (
    <>
      <SendForm contacts={payable} currency={currency} onSend={start} />
      <CommandBox contacts={payable} onSend={start} initialText={initialText} />
    </>
  );
}

interface SendBodyProps {
  readonly userId: string;
  readonly signer: Signer & { readonly wallet: Address };
  readonly slot: SendSlot<SendController>;
  readonly handoff: CommandHandoff;
}

/** The send in progress, kept in the slot across sections, and the form while a send can start. */
function SendBody({ userId, signer, slot, handoff }: SendBodyProps) {
  const t = useTranslations('SigningFailure');
  const chain = useBrowserChain();
  const { controller, state } = useSendController({ wallet: signer.wallet, chain, slot });
  return (
    <>
      {signer.status === 'no-mfa' && <p role="note">{t('mfa_not_enrolled')}</p>}
      {state.phase === 'waiting' && (
        <WaitingOffer
          userId={userId}
          wallet={signer.wallet}
          waiting={state.waiting}
          controller={controller}
        />
      )}
      <SendProgress
        state={state}
        controller={controller}
        onApprove={() => {
          controller.approve(signer.signCheckedTransaction);
        }}
      />
      {canStart(state) && (
        <SendStart
          userId={userId}
          wallet={signer.wallet}
          controller={controller}
          handoff={handoff}
        />
      )}
    </>
  );
}

/**
 * Send: to a contact from the address book verified in this browser, in
 * SOL, USDC or USDT, planned by the server, checked and previewed here,
 * approved with the passkey, followed on this browser's own RPC. The
 * controller lives in `slot`, which the signed-in view holds above the
 * section switch, so a send in progress survives leaving this section.
 * Says plainly when sending isn't available yet and on a browser that
 * can't verify signatures.
 */
export function SendSection({
  slot,
  handoff,
}: {
  readonly slot: SendSlot<SendController>;
  readonly handoff: CommandHandoff;
}) {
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
        wallet !== null && (
          <SendBody
            key={wallet}
            userId={user.id}
            signer={{ ...signer, wallet }}
            slot={slot}
            handoff={handoff}
          />
        )
      )}
    </section>
  );
}
