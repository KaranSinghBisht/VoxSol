import { TOKEN_SYMBOLS } from '@voxsol/intents/tokens';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { TOKEN_POLICY, type MintFacts } from '../facts';
import { TOKEN_WARNING_KEYS, tokenWarnings, warningKeysFor, type TokenWarning } from '../warnings';

const translators = {
  en: createTranslator({ locale: 'en', messages: en, namespace: 'TokenWarning' }),
  hi: createTranslator({ locale: 'hi', messages: hi, namespace: 'TokenWarning' }),
};

function spoken(locale: 'en' | 'hi', warnings: readonly TokenWarning[]): string[] {
  return warnings.map(({ key, values }) => translators[locale](key, values));
}

describe('tokenWarnings', () => {
  it('has nothing to say about SOL', () => {
    expect(tokenWarnings('SOL')).toEqual([]);
  });

  it('says in English that the issuers of USDC and USDT can freeze them', () => {
    expect(spoken('en', tokenWarnings('USDC'))).toEqual([
      "The issuer of USDC, Circle, can freeze it in any wallet. Frozen USDC can't be moved.",
    ]);
    expect(spoken('en', tokenWarnings('USDT'))).toEqual([
      "The issuer of USDT, Tether, can freeze it in any wallet. Frozen USDT can't be moved.",
    ]);
  });

  it('says the same in Hindi, with the names in Latin script', () => {
    expect(spoken('hi', tokenWarnings('USDC'))).toEqual([
      'USDC जारी करने वाली कंपनी Circle इसे किसी भी वॉलेट में फ़्रीज़ कर सकती है। फ़्रीज़ हुआ USDC कहीं भेजा नहीं जा सकता।',
    ]);
    expect(spoken('hi', tokenWarnings('USDT'))).toEqual([
      'USDT जारी करने वाली कंपनी Tether इसे किसी भी वॉलेट में फ़्रीज़ कर सकती है। फ़्रीज़ हुआ USDT कहीं भेजा नहीं जा सकता।',
    ]);
  });

  it('has exactly one sentence per warning in both languages, without em dashes', () => {
    expect(Object.keys(en.TokenWarning).sort()).toEqual([...TOKEN_WARNING_KEYS].sort());
    expect(Object.keys(hi.TokenWarning).sort()).toEqual([...TOKEN_WARNING_KEYS].sort());
    expect(JSON.stringify([en.TokenWarning, hi.TokenWarning])).not.toContain(
      String.fromCodePoint(0x2014),
    );
  });

  it('names an issuer for every beta token that has a warning', () => {
    for (const symbol of TOKEN_SYMBOLS) {
      const { issuer, facts } = TOKEN_POLICY[symbol];
      if (warningKeysFor(facts).length > 0) expect(issuer).not.toBeNull();
    }
  });
});

describe('warningKeysFor a Token-2022 mint', () => {
  const pyusdLike: MintFacts = {
    program: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
    decimals: 6,
    mintAuthority: 'DRXA1H9SjZPyPCEeuAWpfwk8GqVW6dZsKFAtdfpFwApX',
    freezeAuthority: '2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk',
    extensions: ['permanentDelegate', 'transferFeeConfig', 'transferHook'],
    permanentDelegate: '2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk',
    transferHookProgram: null,
    transferFeeBasisPoints: 0,
  };

  it('warns about every control, clawback first', () => {
    expect(warningKeysFor(pyusdLike)).toEqual([
      'clawback',
      'freeze',
      'transfer_fee',
      'transfer_hook',
    ]);
  });

  it('warns about nothing for a mint without controls', () => {
    expect(warningKeysFor(TOKEN_POLICY.SOL.facts)).toEqual([]);
  });

  it.each(['en', 'hi'] as const)(
    'has a %s sentence for every warning, naming token and issuer',
    (locale) => {
      const values = { token: 'PYUSD', issuer: 'Paxos' };
      for (const key of TOKEN_WARNING_KEYS) {
        const sentence = translators[locale](key, values);
        expect(sentence).toContain('PYUSD');
        expect(sentence).toContain('Paxos');
        expect(sentence).not.toMatch(/[{}]/u);
      }
    },
  );
});
