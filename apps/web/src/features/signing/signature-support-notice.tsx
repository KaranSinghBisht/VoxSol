'use client';

import { useTranslations } from 'next-intl';
import { CARD } from '@/ui/styles';
import { useSignatureSupport } from './use-signature-support';

/**
 * A plain notice, at the top of the signed-in view, on a browser that can't
 * verify signatures: VoxSol won't sign anything there, so payments and
 * contacts need a newer browser. Balances and receiving still work.
 */
export function SignatureSupportNotice() {
  const t = useTranslations('Signing');
  const support = useSignatureSupport();
  if (support !== 'unsupported') return null;
  return (
    <section role="alert" className={CARD}>
      <h2 className="wide text-xl leading-snug">{t('unsupportedTitle')}</h2>
      <p>{t('unsupported')}</p>
    </section>
  );
}
