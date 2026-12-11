'use client';

import type { User } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { readSafetyStatus } from '@/features/account-safety/safety-status';

/**
 * Until the safety checklist is complete, by the checklist's own reading,
 * ask for that before money is added. The section is named by its own title
 * so the two can't drift apart. Once the three items are done, there is
 * nothing to say here.
 */
export function ReceiveBetaNote({
  user,
}: {
  readonly user: Pick<User, 'linkedAccounts' | 'mfaMethods'> | null;
}) {
  const t = useTranslations('Receive');
  const tSafety = useTranslations('Safety');
  const status = user === null ? null : readSafetyStatus(user);
  if (status === null || status.done === status.total) return null;
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-3 text-sm">
      <p>{t('safetyFirst', { safety: tSafety('title') })}</p>
    </div>
  );
}
