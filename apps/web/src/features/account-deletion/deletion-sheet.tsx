'use client';

import { useMfa, usePrivy } from '@privy-io/react-auth';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  portfolioServerSnapshot,
  portfolioSnapshot,
  subscribePortfolio,
} from '@/features/portfolio/loaded-holdings';
import { mfaEnrolledOf } from '@/features/signing/mfa-enrolled';
import { CARD_FIELD, FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { confirmWord, confirmWordMatches } from './confirm-word';
import { completeAsk, DELETION_API } from './deletion-api';
import { heldTokens, type HeldLine } from './holdings-notice';

/** The passkey or authenticator prompt, then the ask. The prompt starts inside the tap. */
function useDeletionConfirm(
  enrolled: boolean,
  promptMfa: () => Promise<void>,
  onClose: () => void,
) {
  const locale = useLocale();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const needsWord = !enrolled;
  const word = confirmWord(locale);
  const matches = confirmWordMatches(typed, locale);
  const ask = () => {
    if (busy || (needsWord && !matches)) return;
    // Nothing is awaited before this: a passkey prompt has to start inside the tap.
    const prompted = enrolled ? promptMfa() : Promise.resolve();
    setFailed(false);
    setBusy(true);
    void completeAsk(prompted, new AbortController().signal, DELETION_API).then(
      (date) => {
        setBusy(false);
        if (date === null) setFailed(true);
        else onClose();
      },
      () => {
        setBusy(false);
        setFailed(true);
      },
    );
  };
  return { typed, setTyped, busy, failed, needsWord, matches, ask, word };
}

/**
 * What deletion does, then what it does not, then the seven days.
 * The approval sheet's shape: a heading that takes focus, then the actions.
 */
export function DeletionSheet({ onClose }: { readonly onClose: () => void }) {
  const t = useTranslations('Deletion');
  const locale = useLocale();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { user } = usePrivy();
  const { promptMfa } = useMfa();
  const lines = heldTokens(
    useSyncExternalStore(subscribePortfolio, portfolioSnapshot, portfolioServerSnapshot),
    locale,
  );
  const confirm = useDeletionConfirm(mfaEnrolledOf(user), promptMfa, onClose);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section aria-labelledby={titleId} className={`${CARD_FIELD} gap-4 pt-5 pb-6`}>
      <h3 id={titleId} ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
        {t('sheetTitle')}
      </h3>
      <Fact title={t('willDeleteTitle')} body={t('willDeleteBody')} />
      <Fact title={t('willKeepTitle')} body={t('willKeepBody')} />
      <Fact title={t('waitTitle')} body={t('waitBody')} />
      {lines !== null && <Holdings lines={lines} />}
      {confirm.needsWord && (
        <WordField
          label={t('wordLabel', { word: confirm.word })}
          value={confirm.typed}
          onChange={confirm.setTyped}
        />
      )}
      {confirm.failed && <p role="alert">{t('failed')}</p>}
      <SheetActions
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        disabled={confirm.busy || (confirm.needsWord && !confirm.matches)}
        onConfirm={confirm.ask}
        onCancel={onClose}
      />
    </section>
  );
}

function Fact({ title, body }: { readonly title: string; readonly body: string }) {
  return (
    <div>
      <h4 className="font-medium">{title}</h4>
      <p>{body}</p>
    </div>
  );
}

/** What is still held, the AI allowance's marked as such, and what to do about it first. */
function Holdings({ lines }: { readonly lines: readonly HeldLine[] }) {
  const t = useTranslations('Deletion');
  return (
    <div>
      <h4 className="font-medium">{t('holdingsTitle')}</h4>
      <ul>
        {lines.map(({ symbol, text, inAllowance }) => (
          <li key={`${symbol} ${String(inAllowance)}`}>
            {inAllowance ? t('holdingsInAllowance', { symbol, amount: text }) : `${symbol} ${text}`}
          </li>
        ))}
      </ul>
      {lines.some((line) => line.inAllowance) && <p>{t('holdingsAllowanceAdvice')}</p>}
      <p>{t('holdingsAdvice')}</p>
    </div>
  );
}

function WordField({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={FIELD}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

function SheetActions(props: {
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly disabled: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className={PRIMARY_BUTTON}
        disabled={props.disabled}
        onClick={props.onConfirm}
      >
        {props.confirmLabel}
      </button>
      <button type="button" className={SECONDARY_BUTTON} onClick={props.onCancel}>
        {props.cancelLabel}
      </button>
    </div>
  );
}
