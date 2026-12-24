'use client';

import { useLocale, useTranslations } from 'next-intl';
import { betaCapText } from '@/features/approval/cap-text';
import { SUPPORT_EMAIL, supportLink } from '@/features/auth/support-email';
import { formatMoney } from '@/features/portfolio/currencies';
import { refusalMessage, type RefusalMessage } from './refusal-message';
import type { SendRefusal } from './send-state';

/** One translator per namespace a refusal can be worded in. */
function useRefusalTranslators() {
  return {
    send: useTranslations('Send'),
    check: useTranslations('CheckRefusal'),
    signing: useTranslations('SigningFailure'),
    screening: useTranslations('Screening'),
    unknown: useTranslations('UnknownReason'),
    limits: useTranslations('Limits'),
    auth: useTranslations('Auth'),
  };
}

type Translators = ReturnType<typeof useRefusalTranslators>;

function words(message: RefusalMessage, t: Translators, locale: 'en' | 'hi') {
  switch (message.namespace) {
    case 'SendErrors':
      return t.send(`errors.${message.key}`);
    case 'SendMismatch':
      return t.send(`mismatch.${message.key}`);
    case 'SendValuation':
      return t.send(`valuation.${message.key}`);
    case 'Send':
      return t.send(message.key);
    case 'CheckRefusal':
      return t.check(message.key);
    case 'SigningFailure':
      return t.signing(message.key);
    case 'Screening':
      return message.key === 'check_unavailable'
        ? t.screening(message.key)
        : t.screening.rich(message.key, { email: SUPPORT_EMAIL, link: supportLink });
    case 'UnknownReason':
      return t.unknown(message.key);
    case 'Auth':
      return t.auth(message.key);
    case 'Limits':
      return limitsWords(message, t, locale);
  }
}

function limitsWords(
  message: Extract<RefusalMessage, { namespace: 'Limits' }>,
  t: Translators,
  locale: 'en' | 'hi',
) {
  if (message.key === 'sol_reserve') return t.limits('sol_reserve', { max: message.max });
  if (message.key === 'new_wallet_minimum') {
    return t.limits('new_wallet_minimum', { min: message.min });
  }
  if (message.key !== 'over_cap') return t.limits(message.key);
  // A refusal without the server's figure can't say what the send is worth.
  if (message.value === null) return t.limits('value_unknown');
  const value = formatMoney(message.value, 'INR', locale);
  return t.limits('over_cap', { cap: betaCapText(locale), value });
}

/** A refusal in fixed words in the page's language. Nothing from a server is shown as text. */
export function RefusalText({ refusal }: { readonly refusal: SendRefusal }) {
  const t = useRefusalTranslators();
  const locale = useLocale();
  return <p role="alert">{words(refusalMessage(refusal), t, locale)}</p>;
}
