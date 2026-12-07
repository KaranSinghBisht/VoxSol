import type { Locale } from 'next-intl';
import { BETA_CAP_INR } from '@/features/limits/beta-cap';

/** The beta cap as the screen states it: whole rupees with Indian grouping, "₹10,000". */
export function betaCapText(locale: Locale): string {
  return new Intl.NumberFormat(`${locale}-IN`, {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(BETA_CAP_INR);
}
