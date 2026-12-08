import { TOKENS } from '@voxsol/intents/tokens';
import type { WirePreview } from './wire-preview';

/**
 * The voice section's example, to hear VoxSol's AI voice before any real
 * preview: a swap of 0.01 SOL for at least 1.78 USDC on Jupiter, with
 * illustrative values (about ₹166 and ₹164) and the 5,000-lamport base fee.
 * Nothing is built, simulated or sent; the server writes the sentence from
 * these fields with @voxsol/spoken-preview, as it does for a real preview.
 */
export const SAMPLE_SWAP: WirePreview = {
  movements: [
    {
      direction: 'out',
      mint: TOKENS.SOL.mint,
      baseUnits: '10000000',
      value: { amount: 166, currency: 'INR' },
      counterparty: { kind: 'swap', venue: 'Jupiter' },
    },
    {
      direction: 'in',
      mint: TOKENS.USDC.mint,
      baseUnits: '1780000',
      value: { amount: 164, currency: 'INR' },
    },
  ],
  networkFee: { lamports: '5000', value: { amount: 0.08, currency: 'INR' } },
};
