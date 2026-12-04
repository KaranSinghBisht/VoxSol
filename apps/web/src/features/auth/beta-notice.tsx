'use client';

import { useTranslations } from 'next-intl';
import { SUPPORT_EMAIL } from './support-email';

/**
 * Above "Sign in": access is by invitation, what works today, and how to ask
 * for an invitation. Privy's own sheet would otherwise be the first to say
 * "sign up", and its refusal the first to mention an invitation.
 */
export function BetaNotice() {
  const t = useTranslations('Auth');
  return (
    <div className="flex flex-col gap-2">
      <p>
        <span className="inline-block rounded-full border border-border px-3 py-0.5 text-sm font-semibold">
          {t('betaLabel')}
        </span>
      </p>
      <p>{t('betaToday')}</p>
      <p className="text-muted-foreground">
        {t.rich('betaInvite', {
          email: SUPPORT_EMAIL,
          link: (chunks) => (
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {chunks}
            </a>
          ),
        })}
      </p>
    </div>
  );
}
