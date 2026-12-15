'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { tradeOffer } from '@/features/allowance/spend/offer-fill';
import type { OfferStatus, PayOffer, TradeOffer } from '@/features/allowance/spend/offer-props';
import { AllowanceOffer } from '@/features/allowance/spend/offer-slot';
import { readCommand, type PayableContact } from '@/features/send/command';
import { readSwapCommand } from '@/features/swap/swap-command';
import type { CommandTarget } from '@/features/voice/command-target';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';

export interface AskActionProps {
  readonly userId: string;
  readonly wallet: string;
  readonly text: string;
  readonly target: CommandTarget;
  readonly contacts: readonly PayableContact[];
  /** Hands the words to Send or Swap, which starts the check from the main wallet. */
  readonly onMain: () => void;
  /** Hands the words to Send or Swap to be read and explained there. */
  readonly onOpen: () => void;
}

type Asked =
  | { readonly pay: PayOffer; readonly trade: null }
  | { readonly pay: null; readonly trade: TradeOffer };

/**
 * The payment or swap the words name, read again here with the same parsers
 * Send and Swap use: the contact's address comes from the book verified in
 * this browser, never from the words. Null when the words do not make one.
 */
export function askedOf(
  target: CommandTarget,
  text: string,
  contacts: readonly PayableContact[],
): Asked | null {
  if (target === 'send') {
    const reading = readCommand(text, contacts);
    if (reading.kind !== 'send') return null;
    const { contact, token, amount } = reading.choice;
    return {
      pay: {
        contact: contact.address,
        name: contact.name,
        token,
        value: amount.value,
        unit: amount.unit,
      },
      trade: null,
    };
  }
  const reading = readSwapCommand(text);
  if (reading.kind !== 'swap') return null;
  const trade = tradeOffer(reading.choice);
  return trade === null ? null : { pay: null, trade };
}

/**
 * What Ask does with a payment or a swap. When the AI allowance can do it,
 * its checked sheet opens right here and one tap approves it. The main
 * wallet is always offered too: it leads when the allowance can't, and it
 * goes to Send or Swap, which start the check at once for the passkey.
 */
export function AskAction(props: AskActionProps) {
  const [status, setStatus] = useState<OfferStatus>('looking');
  const [asked] = useState(() => askedOf(props.target, props.text, props.contacts));
  if (asked === null) return <OpenButton target={props.target} onOpen={props.onOpen} />;
  return (
    <div className="flex flex-col gap-3">
      <AllowanceOffer
        userId={props.userId}
        wallet={props.wallet}
        requestId={null}
        pay={asked.pay}
        trade={asked.trade}
        opensItself
        onStatus={setStatus}
      />
      <MainWallet status={status} target={props.target} onMain={props.onMain} />
    </div>
  );
}

function MainWallet({
  status,
  target,
  onMain,
}: {
  readonly status: OfferStatus;
  readonly target: CommandTarget;
  readonly onMain: () => void;
}) {
  const send = useTranslations('Send');
  const swap = useTranslations('Swap');
  if (status === 'looking' || status === 'sheet' || status === 'settled') return null;
  return (
    <button
      type="button"
      className={status === 'none' ? PRIMARY_BUTTON : SECONDARY_BUTTON}
      onClick={onMain}
    >
      {target === 'send' ? send('payMain') : swap('swapMain')}
    </button>
  );
}

function OpenButton({
  target,
  onOpen,
}: {
  readonly target: CommandTarget;
  readonly onOpen: () => void;
}) {
  const voice = useTranslations('Voice');
  return (
    <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={onOpen}>
      {target === 'send' ? voice('useInSend') : voice('useInSwap')}
    </button>
  );
}
