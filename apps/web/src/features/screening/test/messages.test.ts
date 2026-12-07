import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import type { ScreeningRefusal } from '../screen';

/** Every refusal screening can produce; the compiler checks the list against the type. */
const KEYS = {
  own_wallet_blocked: true,
  recipient_blocked: true,
  check_unavailable: true,
} satisfies Record<ScreeningRefusal, true>;

const translators = {
  en: createTranslator({ locale: 'en', messages: en, namespace: 'Screening' }),
  hi: createTranslator({ locale: 'hi', messages: hi, namespace: 'Screening' }),
};

const email = 'support@voxsol.app';
const markup = { email, link: (chunks: string) => `[${chunks}]` };

describe('the Screening messages', () => {
  it('has exactly the refusals screening produces, in both languages', () => {
    expect(Object.keys(en.Screening).sort()).toEqual(Object.keys(KEYS).sort());
    expect(Object.keys(hi.Screening).sort()).toEqual(Object.keys(KEYS).sort());
    expect(JSON.stringify([en.Screening, hi.Screening])).not.toContain(
      String.fromCodePoint(0x2014),
    );
  });

  it.each(['en', 'hi'] as const)('fills every placeholder in %s', (locale) => {
    for (const key of Object.keys(KEYS) as ScreeningRefusal[]) {
      expect(translators[locale].markup(key, markup)).not.toMatch(/[{}<>]/u);
    }
  });

  it('refuses a recipient without saying why, and offers a contact', () => {
    expect(translators.en.markup('recipient_blocked', markup)).toBe(
      "VoxSol can't send to this address. If you think this is a mistake, write to [support@voxsol.app].",
    );
    expect(translators.hi.markup('recipient_blocked', markup)).toBe(
      'VoxSol इस पते पर पैसे नहीं भेज सकता। अगर आपको लगता है कि यह ग़लती है, तो [support@voxsol.app] पर लिखें।',
    );
  });

  it('says nothing moved when the check could not run', () => {
    expect(translators.en('check_unavailable')).toBe(
      "VoxSol couldn't finish a safety check, so nothing was sent or swapped. Please try again later.",
    );
  });
});
