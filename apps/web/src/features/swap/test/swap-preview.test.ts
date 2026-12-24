import type { Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import type { ObservedChange } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { buildSwapPreview, type PreviewFacts } from '../swap-preview';

const USDC = TOKENS.USDC.mint as Address;
const USDT = TOKENS.USDT.mint as Address;
/** SOL at $80, the stablecoins at $1, ₹90 to the dollar. */
const PRICES = { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 };

/** 10 USDC gives 9.99 USDT, for a network fee of 0.000005 SOL. */
const OBSERVED: ObservedChange = {
  movements: [
    { mint: USDC, leaves: 10_000_000n, arrives: 0n },
    { mint: USDT, leaves: 0n, arrives: 9_990_000n },
  ],
  fee: { payer: bytesAddress(1), paidByUser: true, base: 5_000n, priority: 0n },
  deposits: {
    intoOwnAccounts: 0n,
    refundedFromOwnAccounts: 0n,
    openedForOthers: [],
    openedOwnAccounts: [],
  },
  authorityChanges: [],
  closedAccounts: [],
  wallet: { lamportsBefore: 1_000_000_000n, lamportsAfter: 999_995_000n },
  accounts: [],
};

function preview(routingFee: PreviewFacts['routingFee'], lang: 'en' | 'hi' = 'en') {
  const facts = { to: 'USDT', minimum: 9_980_000n, routingFee } as const;
  const built = buildSwapPreview(OBSERVED, facts, PRICES, lang);
  if (built === null) throw new Error('no preview');
  return built;
}

const feeOf = (amount: string | null) => ({ mint: TOKENS.USDC.mint, bps: '20', amount });

const TEXT =
  'You swap 10 USDC (about ₹900) on Jupiter Ultra and receive at least 9.98 USDT (about ₹898). Network fee: 0.000005 SOL (about ₹0.04).';

describe('buildSwapPreview: pinned sentences', () => {
  it('says the minimum, not what the simulation showed arriving', () => {
    const { text, speech } = preview(null);
    expect(text).toBe(TEXT);
    expect(speech).toBe(
      'You swap ten U S D C, about nine hundred rupees, on Jupiter Ultra, and receive at least nine point nine eight U S D T, about eight hundred ninety eight rupees. Network fee, zero point zero zero zero zero zero five Sol, about four paise.',
    );
  });

  it('says Jupiter’s fee when it is an amount', () => {
    expect(preview(feeOf('20000')).text).toBe(`${TEXT} Routing fee: 0.02 USDC (about ₹2).`);
    expect(preview(feeOf('20000')).speech).toContain(
      'Routing fee, zero point zero two U S D C, about two rupees.',
    );
  });

  it('says no fee sentence for a fee of nothing, or one stated only as a rate', () => {
    expect(preview(feeOf('0')).text).toBe(TEXT);
    expect(preview(feeOf(null)).text).toBe(TEXT);
  });

  it('in Hindi', () => {
    expect(preview(feeOf('20000'), 'hi').text).toBe(
      'आप Jupiter Ultra पर 10 USDC (लगभग ₹900) स्वैप करेंगे और कम से कम 9.98 USDT (लगभग ₹898) पाएंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.04) लगेगी। रूटिंग फ़ीस 0.02 USDC (लगभग ₹2) लगेगी।',
    );
  });
});
