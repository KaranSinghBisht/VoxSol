import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import type { RefusalMessage } from '@/features/send/refusal-message';
import type { CapMessage } from '../cap-message';
import type { ReserveMessage } from '../sol-reserve';

/** What a send alone is refused for: the network's own limit on opening a wallet. */
type SendLimit = Extract<RefusalMessage, { readonly namespace: 'Limits' }>['key'];
type LimitKey = CapMessage['key'] | ReserveMessage['key'] | SendLimit;

/** Every key a limit refusal can produce; the compiler checks the list against the types. */
const KEYS = {
  over_cap: true,
  over_cap_converted: true,
  value_unknown: true,
  sol_reserve: true,
  sol_reserve_empty: true,
  fee_over_cap: true,
  fee_short: true,
  new_wallet_minimum: true,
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
  min: '0.0003296',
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

  it('says how much SOL can go, and that the reserve stays in the user’s own wallet', () => {
    expect(translators.en('sol_reserve', VALUES)).toBe(
      'VoxSol always leaves 0.005 SOL in your wallet to pay fees. You can use up to 0.994995 SOL here.',
    );
    expect(translators.hi('sol_reserve', VALUES)).toBe(
      'VoxSol फ़ीस भरने के लिए आपके वॉलेट में हमेशा 0.005 SOL छोड़ देता है। यहाँ आप ज़्यादा से ज़्यादा 0.994995 SOL इस्तेमाल कर सकते हैं।',
    );
  });

  it('says how much a wallet nobody has used must be sent, and that nothing went', () => {
    expect(translators.en('new_wallet_minimum', VALUES)).toBe(
      "This contact's wallet is new on Solana, and the network won't open it with less than 0.0003296 SOL, so nothing was sent. Send at least 0.0003296 SOL.",
    );
    expect(translators.hi('new_wallet_minimum', VALUES)).toBe(
      'इस कॉन्टैक्ट का वॉलेट Solana पर नया है, और नेटवर्क उसे 0.0003296 SOL से कम में नहीं खोलता, इसलिए कुछ नहीं भेजा गया। कम से कम 0.0003296 SOL भेजें।',
    );
  });

  it('says in Hindi that the value cannot be checked against the limit', () => {
    expect(translators.hi('value_unknown')).toBe(
      'अभी कीमतें उपलब्ध नहीं हैं, इसलिए इसे बीटा की सीमा के हिसाब से जाँचा नहीं जा सकता। कृपया एक मिनट बाद फिर से कोशिश करें।',
    );
  });

  it('never says VoxSol keeps the SOL', () => {
    expect(JSON.stringify([en.Limits, hi.Limits])).not.toMatch(/keeps|रखता/u);
  });

  it('tells a wallet short of the fee only that, without the reserve', () => {
    expect(translators.en('fee_short')).toBe(
      "There isn't enough SOL in your wallet to pay the network fee for this. Add a little SOL first.",
    );
    expect(translators.hi('fee_short')).toBe(
      'इसकी नेटवर्क फ़ीस भरने के लिए आपके वॉलेट में काफ़ी SOL नहीं है। पहले थोड़ा SOL जोड़ें।',
    );
  });

  it('puts "इसके लिए उससे ऊपर" in the Hindi for no SOL above the reserve', () => {
    expect(translators.hi('sol_reserve_empty')).toContain('इसके लिए उससे ऊपर काफ़ी SOL नहीं है');
  });
});
