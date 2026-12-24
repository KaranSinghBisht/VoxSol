'use client';

import { tokenForMint } from '@voxsol/intents/tokens';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { ApprovalSheet } from '@/features/approval/approval-sheet';
import { Ending } from '@/features/approval/ending';
import { PRIMARY_BUTTON, TEXT_BUTTON } from '@/ui/styles';
import { ALLOWANCE_TOKENS } from '../constants';
import { allowanceShown } from '../enabled';
import type { AllowancePermit } from '../gate/permit';
import type { SpendShown } from '../gate/summary';
import { amountText } from './amount-text';
import type { ScreenOutcome } from './machine';
import { useAllowanceOffer } from './offer-hook';
import type { OfferNote } from './offer-look';
import { canLeave, notSentWords, statusOf, type OfferModel, type Sentence } from './offer-model';
import type { OfferProps, OfferStatus } from './offer-props';
import { spendPreview } from './sheet-words';

type Phrase = ReturnType<typeof useTranslations<'Allowance.spend'>>;
type SheetModel = Extract<OfferModel, { kind: 'sheet' }>;

type Role = 'pay' | 'trade';

const NOTE_KEYS = { fee_low: 'feeLow', payee_no_account: 'noAccount', paused: 'paused' } as const;

/** The offer, loaded only after the flag. The flag is checked again so a direct import stays blank. */
export function AllowanceOfferLive(props: OfferProps) {
  const model = useAllowanceOffer(props);
  const asked = props.opensItself === true;
  useReportStatus(statusOf(model), props.onStatus);
  useOpensItself(model, asked);
  if (!allowanceShown()) return null;
  return <OfferBody model={model} role={props.trade === null ? 'pay' : 'trade'} asked={asked} />;
}

function useReportStatus(
  status: OfferStatus,
  onStatus: ((status: OfferStatus) => void) | undefined,
): void {
  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);
}

/**
 * Ask's offer opens its checked sheet once, as soon as the allowance says it
 * can. Opening is not signing: the sheet still waits for the Approve tap.
 * After a Cancel the button stays a button.
 */
function useOpensItself(model: OfferModel, asked: boolean): void {
  const opened = useRef(false);
  const open = model.kind === 'button' && !model.opening ? model.onOpen : null;
  useEffect(() => {
    if (!asked || opened.current || open === null) return;
    opened.current = true;
    open();
  }, [asked, open]);
}

function OfferBody({
  model,
  role,
  asked,
}: {
  readonly model: OfferModel;
  readonly role: Role;
  readonly asked: boolean;
}) {
  if (model.kind === 'hidden') return null;
  if (model.kind === 'looking') return asked ? <Looking /> : null;
  if (model.kind === 'note') return <Note note={model.note} sentence={model.sentence} />;
  if (model.kind === 'sentence') return <Outcome sentence={model.sentence} />;
  if (model.kind === 'button') return <OfferButton model={model} role={role} />;
  return <SpendSheet model={model} />;
}

function Looking() {
  const t = useTranslations('Allowance.spend');
  return <p role="status">{t('looking')}</p>;
}

function Outcome({ sentence }: { readonly sentence: Sentence }) {
  const t = useTranslations('Allowance.spend');
  return <p role="status">{t(sentence)}</p>;
}

function Note({
  note,
  sentence,
}: {
  readonly note: OfferNote;
  readonly sentence: Sentence | null;
}) {
  const t = useTranslations('Allowance.spend');
  return (
    <div className="flex flex-col gap-1">
      {sentence !== null && <p role="status">{t(sentence)}</p>}
      <p role="note">{t(NOTE_KEYS[note])}</p>
    </div>
  );
}

/** The allowance's own button, as big as the main wallet's: what it pays from is in its name. */
function OfferButton({
  model,
  role,
}: {
  readonly model: Extract<OfferModel, { kind: 'button' }>;
  readonly role: Role;
}) {
  const t = useTranslations('Allowance.spend');
  const amount = amountText(model.left, model.decimals, model.symbol);
  return (
    <div className="flex flex-col gap-2">
      {model.sentence !== null && <p role="status">{t(model.sentence)}</p>}
      <button
        type="button"
        className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={model.opening}
        onClick={() => {
          if (!model.opening) model.onOpen();
        }}
      >
        {t(role === 'trade' ? 'tradeButton' : 'payButton')}
      </button>
      {model.opening && <p role="status">{t('opening')}</p>}
      <p className="text-sm text-muted-foreground">{t('leftTap', { amount })}</p>
    </div>
  );
}

function SpendSheet({ model }: { readonly model: SheetModel }) {
  const permit = model.machine.permit;
  const spend = permit?.summary.spend;
  if (permit === null || spend === undefined) return <StatusLine model={model} />;
  return <CheckedSheet model={model} permit={permit} spend={spend} />;
}

/** How it ended, or that nobody can say yet. There is nothing here to cancel any more. */
function StatusLine({ model }: { readonly model: SheetModel }) {
  const t = useTranslations('Allowance.spend');
  const what = useAskedWords(model);
  if (model.sentence === 'confirmed') return <Ending final what={what} text={t('confirmed')} />;
  const key =
    model.sentence ?? (model.machine.kind === 'trade' ? 'cannotTellTrade' : 'cannotTellPay');
  return <p role="status">{t(key)}</p>;
}

/** The payment or swap in the words Send and Swap use. Null for one picked up after a reload. */
function useAskedWords({ asked, name }: SheetModel): string | null {
  const send = useTranslations('Send');
  const swap = useTranslations('Swap');
  if (asked === null) return null;
  const amount = formatTokenAmount({ mint: asked.mint, baseUnits: asked.amount });
  if (asked.outputMint !== null) {
    const to = tokenForMint(asked.outputMint);
    return to === null ? null : swap('what', { amount, to });
  }
  return name === null ? null : send('what', { amount, name });
}

function warningsOf(screen: ScreenOutcome, t: Phrase): readonly string[] {
  if (screen === 'listed') return [t('listed')];
  if (screen === 'cannot_say') return [t('cannotSay')];
  return [];
}

function busyOf(model: SheetModel, t: Phrase): string | null {
  if (model.sentence !== null) return null;
  if (model.machine.sent) return t('sent');
  if (model.machine.phase === 'signing' || model.machine.phase === 'regate') return t('checking');
  if (model.machine.phase === 'following') {
    return t(model.machine.kind === 'trade' ? 'cannotTellTrade' : 'cannotTellPay');
  }
  return null;
}

function counterparty(model: SheetModel, spend: SpendShown) {
  if (spend.kind === 'trade') return { kind: 'swap' as const, venue: 'Jupiter' };
  return { kind: 'contact' as const, name: model.name ?? '', address: spend.contact ?? '' };
}

function CheckedSheet({
  model,
  permit,
  spend,
}: {
  readonly model: SheetModel;
  readonly permit: AllowancePermit;
  readonly spend: SpendShown;
}) {
  const t = useTranslations('Allowance.spend');
  const locale = useLocale();
  const lang = locale === 'hi' ? 'hi' : 'en';
  const preview = spendPreview(permit.summary, counterparty(model, spend), lang, model.prices);
  return (
    <div className="flex flex-col gap-3">
      {model.sentence !== null && <p role="status">{t(model.sentence)}</p>}
      <ApprovalSheet
        from="allowance"
        preview={preview}
        details={<SheetDetails model={model} spend={spend} />}
        warnings={warningsOf(model.machine.screen, t)}
        notice={model.machine.phase === 'refused' ? t(notSentWords(model.machine.code)) : null}
        busy={busyOf(model, t)}
        canApprove={model.machine.canApprove && model.machine.phase === 'sheet'}
        onApprove={model.onApprove}
        onCancel={canLeave(model) ? model.onCancel : null}
      />
    </div>
  );
}

function leftAfter(spend: SpendShown): string {
  const token = ALLOWANCE_TOKENS.find((item) => item.mint === spend.inputMint);
  if (token === undefined) return '';
  return amountText(spend.leftAfter, token.decimals, token.symbol);
}

function SheetDetails({
  model,
  spend,
}: {
  readonly model: SheetModel;
  readonly spend: SpendShown;
}) {
  const t = useTranslations('Allowance.spend');
  const send = useTranslations('Send');
  const left = leftAfter(spend);
  return (
    <div className="flex flex-col gap-1">
      {spend.contact !== null && (
        <div>
          <p className="text-sm text-muted-foreground">{send('fullAddress')}</p>
          <p className="font-mono text-sm break-all select-all">{spend.contact}</p>
        </div>
      )}
      {left !== '' && <p>{t('leftAfter', { amount: left })}</p>}
      {model.machine.phase === 'changed' && (
        <button type="button" className={TEXT_BUTTON} onClick={model.onAck}>
          {t('lookAgain')}
        </button>
      )}
    </div>
  );
}
