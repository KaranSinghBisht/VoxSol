import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import type { CapMessage } from '../cap-message';
import type { ReserveMessage } from '../sol-reserve';

type LimitKey = CapMessage['key'] | ReserveMessage['key'];

/** Every key a limit refusal can produce; the compiler checks the list against the types. */
const KEYS = {
  over_cap: true,
  over_cap_converted: true,
  value_unknown: true,
  sol_reserve: true,
  sol_reserve_empty: true,
} satisfies Record<LimitKey, true>;

const translators = {
  en: createTranslator({ locale: 'en', messages: en, namespace: 'Limits' }),
  hi: createTranslator({ locale: 'hi', messages: hi, namespace: 'Limits' }),
};

const VALUES = {
  cap: '₹10,000',
  value: '₹18,500',
  capLocal: '€92.97',
  valueLocal: '€172.00',
  max: '0.994995',
};

describe('the Limits messages', () => {
  it('has exactly the keys the limits produce, in both languages', () => {
    expect(Object.keys(en.Limits).sort()).toEqual(Object.keys(KEYS).sort());
    expect(Object.keys(hi.Limits).sort()).toEqual(Object.keys(KEYS).sort());
    expect(JSON.stringify([en.Limits, hi.Limits])).not.toContain(String.fromCodePoint(0x2014));
  });

  it.each(['en', 'hi'] as const)('fills every placeholder in %s', (locale) => {
    for (const key of Object.keys(KEYS) as LimitKey[]) {
      expect(translators[locale](key, VALUES)).not.toMatch(/[{}]/u);
    }
  });

  it('states the cap in rupees first, then in the user’s currency', () => {
    expect(translators.en('over_cap_converted', VALUES)).toBe(
      'During the beta, one transaction can be worth up to ₹10,000 (about €92.97). This one is worth about €172.00.',
    );
    expect(translators.hi('over_cap_converted', VALUES)).toBe(
      'बीटा में एक ट्रांज़ैक्शन ज़्यादा से ज़्यादा ₹10,000 (लगभग €92.97) का हो सकता है। यह लगभग €172.00 का है।',
    );
  });

  it('tells a rupee user the cap and the value in rupees', () => {
    expect(translators.en('over_cap', VALUES)).toBe(
      'During the beta, one transaction can be worth up to ₹10,000. This one is worth about ₹18,500.',
    );
  });

  it('says how much SOL can go', () => {
    expect(translators.en('sol_reserve', VALUES)).toBe(
      'VoxSol always keeps 0.005 SOL in your wallet for fees. You can use up to 0.994995 SOL here.',
    );
    expect(translators.hi('sol_reserve', VALUES)).toBe(
      'VoxSol फ़ीस के लिए आपके वॉलेट में हमेशा 0.005 SOL रखता है। यहाँ आप ज़्यादा से ज़्यादा 0.994995 SOL इस्तेमाल कर सकते हैं।',
    );
  });
});
