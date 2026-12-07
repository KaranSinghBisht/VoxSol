'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { LEGAL_LINK } from './legal-link-style.ts';

/** Under "Sign in": signing in means agreeing to the Terms and the privacy notice. */
export function SignInAgreement() {
  const t = useTranslations('Legal');
  return (
    <p className="text-sm text-muted-foreground">
      {t.rich('agreement', {
        terms: (chunks) => (
          <Link href="/terms" className={LEGAL_LINK}>
            {chunks}
          </Link>
        ),
        privacy: (chunks) => (
          <Link href="/privacy" className={LEGAL_LINK}>
            {chunks}
          </Link>
        ),
      })}
    </p>
  );
}
