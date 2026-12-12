'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ApprovalSheet } from '@/features/approval/approval-sheet';
import { SECONDARY_BUTTON, TEXT_BUTTON } from '@/ui/styles';
import { ALLOWANCE_TOKENS } from '../constants';
import { allowanceShown } from '../enabled';
import type { AllowancePermit } from '../gate/permit';
import type { SpendShown } from '../gate/summary';
import { amountText } from './amount-text';
import type { ScreenOutcome } from './machine';
import { useAllowanceOffer } from './offer-hook';
import { canLeave, type OfferModel, type Sentence } from './offer-model';
import type { OfferProps } from './offer-props';
import { spendPreview } from './sheet-words';

type Phrase = ReturnType<typeof useTranslations<'Allowance.spend'>>;
type SheetModel = Extract<OfferModel, { kind: 'sheet' }>;

/** The offer, loaded only after the flag. The flag is checked again so a direct import stays blank. */
export function AllowanceOfferLive(props: OfferProps) {
  const model = useAllowanceOffer(props);
  if (!allowanceShown()) return null;
  return <OfferBody model={model} />;
}

function OfferBody({ model }: { readonly model: OfferModel }) {
  if (model.kind === 'hidden') return null;
  if (model.kind === 'note') return <Note note={model.note} sentence={model.sentence} />;
  if (model.kind === 'sentence') return <Outcome sentence={model.sentence} />;
  if (model.kind === 'button') return <OfferButton model={model} />;
  return <SpendSheet model={model} />;
}

function Outcome({ sentence }: { readonly sentence: Sentence }) {
  const t = useTranslations('Allowance.spend');
  return <p role="status">{t(sentence)}</p>;
}

function Note({
  note,
  sentence,
}: {
  readonly note: 'fee_low' | 'payee_no_account';
  readonly sentence: Sentence | null;
}) {
  const t = useTranslations('Allowance.spend');
  return (
    <div className="flex flex-col gap-1">
      {sentence !== null && <p role="status">{t(sentence)}</p>}
      <p role="note">{t(note === 'fee_low' ? 'feeLow' : 'noAccount')}</p>
    </div>
  );
}

function OfferButton({ model }: { readonly model: Extract<OfferModel, { kind: 'button' }> }) {
  const t = useTranslations('Allowance.spend');
  const amount = amountText(model.left, model.decimals, model.symbol);
  return (
    <div className="flex flex-col gap-1">
      {model.sentence !== null && <p role="status">{t(model.sentence)}</p>}
      <button type="button" className={TEXT_BUTTON} onClick={model.onOpen}>
        {t('offer')}
      </button>
      <p>{t('leftToday', { amount })}</p>
    </div>
  );
}

function SpendSheet({ model }: { readonly model: SheetModel }) {
  const permit = model.machine.permit;
  const spend = permit?.summary.spend;
  if (permit === null || spend === undefined) return <StatusLine model={model} />;
  return <CheckedSheet model={model} permit={permit} spend={spend} />;
}

function StatusLine({ model }: { readonly model: SheetModel }) {
  const t = useTranslations('Allowance.spend');
  const approval = useTranslations('Approval');
  const key =
    model.sentence ?? (model.machine.kind === 'trade' ? 'cannotTellTrade' : 'cannotTellPay');
  return (
    <div className="flex flex-col gap-3">
      <p role="status">{t(key)}</p>
      {canLeave(model) && (
        <button type="button" className={SECONDARY_BUTTON} onClick={model.onCancel}>
          {approval('cancel')}
        </button>
      )}
    </div>
  );
}

function warningsOf(screen: ScreenOutcome, t: Phrase): readonly string[] {
  if (screen === 'listed') return [t('listed')];
  if (screen === 'cannot_say') return [t('cannotSay')];
  return [];
}

function busyOf(model: SheetModel, t: Phrase): string | null {
  if (model.sentence !== null) return null;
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
  const preview = spendPreview(permit.summary, counterparty(model, spend), lang);
  return (
    <div className="flex flex-col gap-3">
      {model.sentence !== null && <p role="status">{t(model.sentence)}</p>}
      <ApprovalSheet
        preview={preview}
        details={<SheetDetails model={model} spend={spend} />}
        warnings={warningsOf(model.machine.screen, t)}
        notice={model.machine.phase === 'refused' ? t('notSent') : null}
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
  const left = leftAfter(spend);
  return (
    <div className="flex flex-col gap-1">
      <p>{t('from')}</p>
      {left !== '' && <p>{t('leftAfter', { amount: left })}</p>}
      {model.machine.phase === 'changed' && (
        <button type="button" className={TEXT_BUTTON} onClick={model.onAck}>
          {t('lookAgain')}
        </button>
      )}
    </div>
  );
}
