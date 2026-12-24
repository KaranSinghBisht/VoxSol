'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { explorerUrl } from '@/features/activity/activity-format';
import { CARD_FIELD, TEXT_BUTTON } from '@/ui/styles';

interface EndingProps {
  /** True only once this browser has read from Solana that it is final: the green tick. */
  readonly final: boolean;
  /** The payment or swap in words, when this screen knows it. */
  readonly what: string | null;
  /** How it stands, in fixed words. */
  readonly text: string;
  /** What can be done next. */
  readonly children?: ReactNode;
}

/**
 * How a payment or a swap stands once it is signed, in the place of the
 * sheet that was approved: a turning ring while Solana decides, then the
 * tick. It takes the focus when it appears, so after the sheet closes the
 * keyboard and a screen reader carry on from what happened.
 */
export function Ending({ final, what, text, children }: EndingProps) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.focus();
  }, []);
  return (
    <div className={`${CARD_FIELD} gap-5 py-6 lg:px-8 lg:py-8`}>
      <Mark final={final} />
      <p role="status" ref={line} tabIndex={-1} className="flex flex-col gap-1.5 outline-none">
        {what !== null && (
          <strong className="wide text-2xl leading-snug wrap-anywhere">{what}</strong>
        )}{' '}
        <span className={what === null ? 'text-lg' : 'text-muted-foreground'}>{text}</span>
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 empty:hidden">{children}</div>
    </div>
  );
}

/** Decoration: the words beside it say the same. */
function Mark({ final }: { readonly final: boolean }) {
  if (!final) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 56 56"
        className="size-14 motion-safe:animate-spin motion-safe:[animation-duration:1.6s]"
        fill="none"
        strokeWidth="4"
      >
        <circle cx="28" cy="28" r="25" className="stroke-border" />
        <path d="M28 3a25 25 0 0 1 25 25" stroke="currentColor" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 56 56" className="size-14" fill="none">
      <circle cx="28" cy="28" r="28" className="fill-go" />
      <path
        d="M17 28.5 25 36.5 40 20"
        className="tick-draw stroke-go-foreground"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Where anyone can check the transaction without VoxSol. Nothing for what isn't a signature. */
export function ExplorerLink({ signature }: { readonly signature: string }) {
  const t = useTranslations('Activity');
  const link = explorerUrl(signature);
  if (link === null) return null;
  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      className={`${TEXT_BUTTON} inline-flex items-center`}
    >
      {t('explorer')}
    </a>
  );
}
