'use client';

import { useTranslations } from 'next-intl';
import type { Signer } from '@/features/signing/use-signer';
import type { ChangeFailure } from './add-contact-flow';

interface ChangeStatusProps {
  readonly phase: 'reviewing' | 'confirming' | 'signing' | 'saving';
  readonly problem: ChangeFailure | null;
  /** Whether the signed change is ready: its number and the book's hash after it. */
  readonly prepared: boolean;
  readonly signerStatus: Signer['status'];
}

/** What a change to the book is doing now, what went wrong, or what it still waits for. */
export function ChangeStatus({ phase, problem, prepared, signerStatus }: ChangeStatusProps) {
  const t = useTranslations('Contacts');
  const tFailure = useTranslations('SigningFailure');
  if (phase === 'signing' || phase === 'saving') return <p role="status">{t(phase)}</p>;
  if (problem !== null) {
    const text =
      problem.step === 'sign' ? tFailure(problem.failure) : t(`changeProblems.${problem.problem}`);
    return <p role="alert">{text}</p>;
  }
  if (signerStatus === 'unsupported') return <p role="alert">{tFailure('not_supported')}</p>;
  if (signerStatus === 'no-mfa') return <p role="alert">{tFailure('mfa_not_enrolled')}</p>;
  if (signerStatus !== 'ready' || !prepared) return <p role="status">{t('preparing')}</p>;
  return null;
}
