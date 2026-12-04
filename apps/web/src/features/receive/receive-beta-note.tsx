'use client';

import { useTranslations } from 'next-intl';

/**
 * Before the address: the beta can receive but not send yet (no send, no
 * key export), so whatever is added stays here until sends ship. And the
 * safety checklist comes first, named by its own title so the two can't
 * drift apart.
 */
export function ReceiveBetaNote() {
  const t = useTranslations('Receive');
  const tSafety = useTranslations('Safety');
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-3 text-sm">
      <p className="font-medium">{t('betaNote')}</p>
      <p>{t('safetyFirst', { safety: tSafety('title') })}</p>
    </div>
  );
}
