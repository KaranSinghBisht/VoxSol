import type { Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import type { ObservedChange } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { NO_PRICES, type PriceSnapshot } from '../amount';
import { buildSendPreview, samePreview } from '../preview';
import { bytesAddress, TOKEN_ACCOUNT_RENT } from './chain-fixtures';

const WALLET = bytesAddress(1);
const MUMMY = { name: 'Mummy', address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address };
const SOL = TOKENS.SOL.mint as Address;
const USDC = TOKENS.USDC.mint as Address;
/** SOL at $80, USDC at $1, ₹90 to the dollar. */
const PRICES: PriceSnapshot = { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 };
const NO_DEPOSITS: ObservedChange['deposits'] = {
  intoOwnAccounts: 0n,
  refundedFromOwnAccounts: 0n,
  openedForOthers: [],
  openedOwnAccounts: [],
};

function observed(movements: ObservedChange['movements'], deposits = NO_DEPOSITS): ObservedChange {
  return {
    movements,
    fee: { payer: WALLET, paidByUser: true, base: 5_000n, priority: 0n },
    deposits,
    authorityChanges: [],
    closedAccounts: [],
    wallet: { lamportsBefore: 1_000_000_000n, lamportsAfter: 0n },
    accounts: [],
  };
}

/** 0.05 SOL to Mummy. */
const SOL_SEND = observed([{ mint: SOL, leaves: 50_000_000n, arrives: 0n }]);

/** 5.555555 USDC (₹500) to Mummy, who has no USDC account yet. */
const USDC_SEND = observed(
  [
    { mint: SOL, leaves: TOKEN_ACCOUNT_RENT, arrives: 0n },
    { mint: USDC, leaves: 5_555_555n, arrives: 0n },
  ],
  {
    ...NO_DEPOSITS,
    openedForOthers: [
      { address: bytesAddress(5), owner: MUMMY.address, mint: USDC, lamports: TOKEN_ACCOUNT_RENT },
    ],
  },
);

function preview(change: ObservedChange, lang: 'en' | 'hi', prices = PRICES) {
  const built = buildSendPreview(change, MUMMY, prices, lang);
  if (built === null) throw new Error('no preview');
  return built;
}

describe('buildSendPreview: pinned sentences', () => {
  it('a SOL send, in English', () => {
    const { text, speech } = preview(SOL_SEND, 'en');
    expect(text).toBe(
      'You send 0.05 SOL (about ₹360) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.04).',
    );
    expect(speech).toBe(
      'You send zero point zero five Sol, about three hundred sixty rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about four paise.',
    );
  });

  it('a SOL send, in Hindi', () => {
    const { text, speech } = preview(SOL_SEND, 'hi');
    expect(text).toBe(
      'आप Mummy (7xKX…gAsU) को 0.05 SOL (लगभग ₹360) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.04) लगेगी।',
    );
    expect(speech).toBe(
      'आप Mummy को शून्य दशमलव शून्य पांच सोल, यानी लगभग तीन सौ साठ रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग चार पैसे, लगेगी।',
    );
  });

  it('a USDC send that opens Mummy’s account, in English: the deposit sentence', () => {
    const { text } = preview(USDC_SEND, 'en');
    expect(text).toBe(
      "You send 5.555555 USDC (about ₹500) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.04). Opening Mummy's USDC account costs 0.00148844 SOL (about ₹11), which stays in Mummy's account.",
    );
  });

  it('a USDC send that opens Mummy’s account, in Hindi', () => {
    const { text } = preview(USDC_SEND, 'hi');
    expect(text).toBe(
      'आप Mummy (7xKX…gAsU) को 5.555555 USDC (लगभग ₹500) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.04) लगेगी। Mummy का USDC खाता खोलने में 0.00148844 SOL (लगभग ₹11) लगेंगे, जो Mummy के खाते में ही रहेंगे।',
    );
  });

  it('says "price unavailable" rather than a value it doesn’t have', () => {
    expect(preview(SOL_SEND, 'en', NO_PRICES).text).toBe(
      'You send 0.05 SOL (price unavailable) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (price unavailable).',
    );
  });

  it('refuses a name the preview library won’t read out', () => {
    const address = { ...MUMMY, name: 'Mummy 9876543210' };
    expect(buildSendPreview(SOL_SEND, address, PRICES, 'en')).toBeNull();
  });
});

describe('samePreview', () => {
  it('tells a preview with another amount from the same one', () => {
    const more = observed([{ mint: SOL, leaves: 50_000_001n, arrives: 0n }]);
    expect(samePreview(preview(SOL_SEND, 'en'), preview(SOL_SEND, 'en'))).toBe(true);
    expect(samePreview(preview(SOL_SEND, 'en'), preview(more, 'en'))).toBe(false);
  });
});
