'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { exitCodeKey, isExitCode } from './exit-sentences';
import { unfinishedKey, type ExitStatus, type UnfinishedView } from './exit-view';

const ALERTS: ReadonlySet<ExitStatus['key']> = new Set([
  'failedNothing',
  'failedFee',
  'unknown',
  'unknownStop',
  'couldNotCheck',
  'feeShort',
  'scanFailed',
  'chain',
  'wouldFail',
  'keyNotRemoved',
  'keyMayRemain',
  'floatStayed',
  'sweepUnknown',
  'closeFailed',
  'submit',
  'mfa',
  'ourFault',
  'signingFailure',
]);

const RETRY: ReadonlySet<ExitStatus['key']> = new Set([
  'chain',
  'wouldFail',
  'failedNothing',
  'failedFee',
]);

export function wantsRetry(statuses: readonly ExitStatus[]): boolean {
  return statuses.some((status) => {
    if (status.key === 'submit') return status.code === 'journal_failed';
    return RETRY.has(status.key);
  });
}

function Focused({ text, alert }: { readonly text: string; readonly alert: boolean }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.focus();
  }, []);
  return (
    <p role={alert ? 'alert' : 'status'} ref={line} tabIndex={-1}>
      {text}
    </p>
  );
}

type Phrase = ReturnType<typeof useTranslations<'Allowance.exit'>>;

function coded(status: ExitStatus, t: Phrase): string | null {
  if (status.key === 'chain' || status.key === 'wouldFail' || status.key === 'submit') {
    return t(exitCodeKey(status.code));
  }
  if (status.key !== 'ourFault') return null;
  return isExitCode(status.code)
    ? t(exitCodeKey(status.code))
    : t('ourFault', { code: status.code });
}

function statusText(
  status: ExitStatus,
  t: Phrase,
  signing: ReturnType<typeof useTranslations<'SigningFailure'>>,
): string {
  const sentence = coded(status, t);
  if (sentence !== null) return sentence;
  if (status.key === 'partial' || status.key === 'partialNeutral') {
    return t(status.key, { done: status.done, total: status.total });
  }
  if (status.key === 'floatStayed') {
    if (status.amount === null) return t('floatStayedPlain');
    return t('floatStayed', { amount: status.amount });
  }
  if (status.key === 'signingFailure') return signing(status.failure);
  return plainStatus(status.key, t);
}

/** Keys whose sentence is just the key. Codes and counts are handled above. */
function plainStatus(key: ExitStatus['key'], t: Phrase): string {
  switch (key) {
    case 'partial':
    case 'partialNeutral':
    case 'floatStayed':
    case 'signingFailure':
    case 'chain':
    case 'wouldFail':
    case 'submit':
    case 'ourFault':
      return t('unknown');
    default:
      return t(key);
  }
}

function StatusRow({ status, focus }: { readonly status: ExitStatus; readonly focus: boolean }) {
  const t = useTranslations('Allowance.exit');
  const signing = useTranslations('SigningFailure');
  const text = statusText(status, t, signing);
  const alert = ALERTS.has(status.key);
  if (!focus) return <p role={alert ? 'alert' : 'status'}>{text}</p>;
  return <Focused text={text} alert={alert} />;
}

export function StatusList({ statuses }: { readonly statuses: readonly ExitStatus[] }) {
  return (
    <>
      {statuses.map((status, index) => (
        <StatusRow key={rowKey(status)} status={status} focus={index === 0} />
      ))}
    </>
  );
}

function rowKey(status: ExitStatus): string {
  if (status.key === 'ourFault') return `ourFault:${status.code}`;
  if (status.key === 'chain' || status.key === 'wouldFail' || status.key === 'submit') {
    return `${status.key}:${status.code}`;
  }
  if (status.key === 'signingFailure') return `signing:${status.failure}`;
  if (status.key === 'partial' || status.key === 'partialNeutral') {
    return `${status.key}:${String(status.done)}:${String(status.total)}`;
  }
  if (status.key === 'floatStayed') return `floatStayed:${status.amount ?? ''}`;
  return status.key;
}

export function UnfinishedList({ rows }: { readonly rows: readonly UnfinishedView[] }) {
  const t = useTranslations('Allowance.exit');
  return (
    <>
      {rows.map((row) => (
        <p key={row.signature} role="status">
          {t(unfinishedKey(row.operation))}
        </p>
      ))}
    </>
  );
}

/** A corrupt row is not listed with a signature, so there is no dismiss. */
export function CorruptLine() {
  const t = useTranslations('Allowance.exit');
  return <p role="alert">{t('corrupt')}</p>;
}
