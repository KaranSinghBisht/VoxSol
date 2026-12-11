import { TOKENS } from '@voxsol/intents/tokens';
import type { BalanceDiff } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { SWAP_ENGINE } from '@/features/swap/swap-preview';
import { fromWirePreview, toWirePreview, WirePreview } from '../wire-preview';

const out = (
  counterparty: Extract<BalanceDiff['movements'][number], { direction: 'out' }>['counterparty'],
) => ({
  direction: 'out' as const,
  mint: TOKENS.USDC.mint,
  baseUnits: 1_500_000n,
  value: { amount: 138, currency: 'INR' as const },
  counterparty,
});
const networkFee = { lamports: 5_000n, value: null };

const SWAP: BalanceDiff = {
  movements: [
    out({ kind: 'swap', venue: SWAP_ENGINE }),
    { direction: 'in', mint: TOKENS.SOL.mint, baseUnits: 26_000_000n, value: null },
  ],
  networkFee,
};
const SEND: BalanceDiff = {
  movements: [
    out({
      kind: 'contact',
      name: 'Mummy',
      address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
    }),
  ],
  networkFee,
};

describe('a preview sent to be spoken', () => {
  it.each([
    ['a swap, named as its sheet names it', SWAP],
    ['a send', SEND],
  ])('is one the server takes, and reads the same there: %s', (_name, diff) => {
    const wire = WirePreview.safeParse(JSON.parse(JSON.stringify(toWirePreview(diff))));
    expect(wire.error).toBeUndefined();
    expect(wire.data && fromWirePreview(wire.data)).toEqual(diff);
  });

  it('is refused when it names a venue nobody reviewed', () => {
    const elsewhere: BalanceDiff = {
      ...SWAP,
      movements: [out({ kind: 'swap', venue: 'Send it to me instead' })],
    };
    expect(WirePreview.safeParse(toWirePreview(elsewhere)).success).toBe(false);
  });
});
