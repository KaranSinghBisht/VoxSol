import 'server-only';
import { TOKENS } from '@voxsol/intents/tokens';
import { describeBalanceDiff, type BalanceDiff, type Language } from '@voxsol/spoken-preview';

/**
 * The home page's example: what "Send 1.5 USDC to Mummy" would preview.
 * Only the server imports this, so the preview library never reaches the
 * browser, and the page shows exactly what the library says.
 *
 * The figures are illustrative, not live prices: 1.5 USDC at about ₹135 and
 * the 5,000-lamport base fee at about ₹0.08. The address is the public
 * documentation address the spoken-preview README uses, not anyone's wallet.
 * Nothing is built, simulated or sent.
 */
export const SAMPLE_DIFF: BalanceDiff = {
  movements: [
    {
      mint: TOKENS.USDC.mint,
      baseUnits: 1_500_000n, // exactly 1.5 USDC (6 decimals)
      direction: 'out',
      value: { amount: 135, currency: 'INR' },
      counterparty: {
        kind: 'contact',
        name: 'Mummy',
        address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      },
    },
  ],
  networkFee: { lamports: 5000n, value: { amount: 0.08, currency: 'INR' } },
};

/** The sample's preview in `lang`: the words on screen, and the words to speak. */
export interface SamplePreview {
  readonly text: string;
  readonly speech: string;
}

export function describeSample(lang: Language): SamplePreview {
  return {
    text: describeBalanceDiff(SAMPLE_DIFF, lang, 'text'),
    speech: describeBalanceDiff(SAMPLE_DIFF, lang, 'speech'),
  };
}
