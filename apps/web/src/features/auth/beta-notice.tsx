'use client';

import { useTranslations } from 'next-intl';
import { SUPPORT_EMAIL, supportLink } from './support-email';

/**
 * Under "Sign in": access is by invitation, what works today, and how to ask
 * for an invitation. Privy's own sheet would otherwise be the first to say
 * "sign up", and its refusal the first to mention an invitation.
 */
export function BetaNotice() {
  const t = useTranslations('Auth');
  return (
    <div className="flex flex-col gap-2">
      <p>
        <strong>{t('betaLabel')}.</strong> {t('betaToday')}
      </p>
      <p className="text-muted-foreground">
        {t.rich('betaInvite', { email: SUPPORT_EMAIL, link: supportLink })}
      </p>
    </div>
  );
}
