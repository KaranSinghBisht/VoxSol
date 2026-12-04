'use client';

import type { User } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { readSafetyStatus } from '@/features/account-safety/safety-status';

/**
 * Before the address: the beta can receive but not send yet (no send, no
 * key export), so whatever is added stays here until sends ship. Until the
 * safety checklist is complete, by the checklist's own reading, it also
 * asks for that first, naming the section by its own title so the two can't
 * drift apart.
 */
export function ReceiveBetaNote({
  user,
}: {
  readonly user: Pick<User, 'linkedAccounts' | 'mfaMethods'> | null;
}) {
  const t = useTranslations('Receive');
  const tSafety = useTranslations('Safety');
  const status = user === null ? null : readSafetyStatus(user);
  const safetyComplete = status !== null && status.done === status.total;
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-3 text-sm">
      <p className="font-medium">{t('betaNote')}</p>
      {!safetyComplete && <p>{t('safetyFirst', { safety: tSafety('title') })}</p>}
    </div>
  );
}
