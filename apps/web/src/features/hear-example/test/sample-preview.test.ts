import { describe, expect, it } from 'vitest';
import { describeSample } from '../sample-preview';
import { splitSentences } from '../speech';

/**
 * The home page shows and speaks these sentences. They come from
 * @voxsol/spoken-preview, so a change in its wording fails here, where
 * someone reads the new sentence before it reaches the page.
 */
describe('describeSample', () => {
  it('reads the English example exactly', () => {
    expect(describeSample('en')).toEqual({
      text: 'You send 1.5 USDC (about ₹135) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.08).',
      speech:
        'You send one point five U S D C, about one hundred thirty five rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about eight paise.',
    });
  });

  it('reads the Hindi example exactly', () => {
    expect(describeSample('hi')).toEqual({
      text: 'आप Mummy (7xKX…gAsU) को 1.5 USDC (लगभग ₹135) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.08) लगेगी।',
      speech:
        'आप Mummy को एक दशमलव पांच यू एस डी सी, यानी लगभग एक सौ पैंतीस रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग आठ पैसे, लगेगी।',
    });
  });

  it.each(['en', 'hi'] as const)('speaks the %s example as two utterances', (lang) => {
    expect(splitSentences(describeSample(lang).speech)).toHaveLength(2);
  });
});
