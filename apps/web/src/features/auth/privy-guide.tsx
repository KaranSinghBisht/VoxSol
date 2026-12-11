'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';

/** Which of Privy's screens a button opens: `approve` is its MFA check before a signature. */
export type PrivyScreen = 'signIn' | 'mfa' | 'email' | 'approve' | 'export';

interface PrivyGuideProps {
  readonly screen: PrivyScreen;
  /**
   * The button that opens the screen. It gets the guide's id for
   * aria-describedby, or undefined when no guide shows.
   */
  readonly children: (describedBy: string | undefined) => ReactNode;
}

/**
 * Privy's screens are English only: Privy has no language option. On Hindi
 * pages this puts a short guide right before each button that opens one,
 * saying the next screen is in English and what to tap there. The button is
 * described by it too, so a screen reader reads it on focus. Other
 * languages get the button alone.
 *
 * It imports nothing from Privy, so the signed-out page can show it before
 * Privy has loaded.
 */
export function PrivyGuide({ screen, children }: PrivyGuideProps) {
  const locale = useLocale();
  const t = useTranslations('PrivyGuide');
  const id = useId();
  if (locale !== 'hi') return <>{children(undefined)}</>;

  return (
    <>
      <div id={id} className="flex flex-col gap-1 rounded-md bg-muted p-3 text-sm">
        <p className="font-medium">{t('title')}</p>
        <p>{t(screen)}</p>
      </div>
      {children(id)}
    </>
  );
}
