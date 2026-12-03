import { TOKEN_SYMBOLS, TOKENS, isSolanaAddress } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import {
  TICKERS,
  describeBalanceDiff,
  formatTokenAmount,
  tokenAmountToWords,
  type BalanceDiff,
  type TokenAmount,
} from '../src/index';
import { FEE, MUMMY, MUMMY_ADDRESS, UNKNOWN_MINT, inr, mintOf, out } from './fixtures';

/** The audit's amount: 1,000,000 base units of the USDC mint. */
const AUDIT_AMOUNT: TokenAmount = { mint: mintOf('USDC'), baseUnits: 1_000_000n };

/** One whole token, in base units: 10 to the registry's decimals. */
const oneToken = (decimals: number): bigint => BigInt(`1${'0'.repeat(decimals)}`);

/** A diff as an untyped caller might still build it, with fields the API no longer takes. */
const looseDiff = (movement: Record<string, unknown>): BalanceDiff => {
  const parts: unknown = {
    movements: [{ ...out('USDC', 1_000_000n, null, MUMMY), ...movement }],
    networkFee: FEE,
  };
  return parts as BalanceDiff;
};

describe('token registry: the audit case', () => {
  it('reads 1,000,000 base units of the USDC mint as one USDC, on screen and in speech', () => {
    expect(formatTokenAmount(AUDIT_AMOUNT)).toBe('1 USDC');
    expect(tokenAmountToWords(AUDIT_AMOUNT, 'en', 'up')).toBe('one U S D C');
    expect(tokenAmountToWords(AUDIT_AMOUNT, 'hi', 'down')).toBe('एक यू एस डी सी');
  });

  it('says one USDC in a full preview, never a thousandth of one', () => {
    const diff: BalanceDiff = {
      movements: [out('USDC', 1_000_000n, inr(88.5), MUMMY)],
      networkFee: FEE,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You send 1 USDC (about ₹89) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03).',
    );
    expect(describeBalanceDiff(diff, 'en', 'speech')).toMatch(/^You send one U S D C, about /);
    for (const mode of ['text', 'speech'] as const) {
      expect(describeBalanceDiff(diff, 'en', mode)).not.toMatch(/0\.001|zero point zero zero one/);
    }
  });

  it.each([6, 9, 0, 18])('refuses decimals from the caller, even %i', (decimals) => {
    const withDecimals = { ...AUDIT_AMOUNT, decimals } as unknown as TokenAmount;
    expect(() => formatTokenAmount(withDecimals)).toThrow(TypeError);
    expect(() => tokenAmountToWords(withDecimals, 'en', 'up')).toThrow(TypeError);
    expect(() => describeBalanceDiff(looseDiff({ decimals }), 'en', 'text')).toThrow(TypeError);
  });

  it('reads each field once, so a mint that changes between reads cannot fool it', () => {
    // A hostile object: the USDC mint on the first read, the SOL mint afterwards,
    // which would pass validation as USDC and then render 1 USDC as 0.001 SOL.
    let reads = 0;
    const shifty = {
      ...out('USDC', 1_000_000n, null, MUMMY),
      get mint() {
        reads += 1;
        return reads === 1 ? mintOf('USDC') : mintOf('SOL');
      },
    };
    const diff: BalanceDiff = { movements: [shifty], networkFee: FEE };
    expect(describeBalanceDiff(diff, 'en', 'text')).toMatch(/^You send 1 USDC /);
    expect(reads).toBe(1);
  });
  it('refuses a symbol from the caller, so a mint and a symbol can never disagree', () => {
    const diff = looseDiff({ mint: mintOf('SOL'), symbol: 'USDC' });
    expect(() => describeBalanceDiff(diff, 'en', 'speech')).toThrow(TypeError);
  });
});

describe('token registry: unknown mints are refused', () => {
  it('uses a real address as the unknown mint, so only the registry refuses it', () => {
    expect(isSolanaAddress(UNKNOWN_MINT)).toBe(true);
  });

  it.each([
    ['BONK, a real mint outside the registry', UNKNOWN_MINT],
    ['the USDC mint with one character changed', `${mintOf('USDC').slice(0, -1)}w`],
    ['a wallet address', MUMMY_ADDRESS],
    ['an empty string', ''],
  ])('refuses %s everywhere', (_label, mint) => {
    expect(() => formatTokenAmount({ mint, baseUnits: 1n })).toThrow(RangeError);
    expect(() => tokenAmountToWords({ mint, baseUnits: 1n }, 'en', 'up')).toThrow(RangeError);
    for (const mode of ['text', 'speech'] as const) {
      expect(() => describeBalanceDiff(looseDiff({ mint }), 'hi', mode)).toThrow(RangeError);
    }
  });
});

describe('token registry: every entry round-trips through the preview', () => {
  it.each(TOKEN_SYMBOLS)('reads one whole %s by its mint alone', (symbol) => {
    const { mint, decimals } = TOKENS[symbol];
    const amount: TokenAmount = { mint, baseUnits: oneToken(decimals) };
    expect(formatTokenAmount(amount)).toBe(`1 ${symbol}`);
    expect(tokenAmountToWords(amount, 'en', 'up')).toBe(`one ${TICKERS[symbol].en}`);
    expect(tokenAmountToWords(amount, 'hi', 'up')).toBe(`एक ${TICKERS[symbol].hi}`);
  });

  it.each(TOKEN_SYMBOLS)('reads one base unit of %s at the registry decimals', (symbol) => {
    const { mint, decimals } = TOKENS[symbol];
    expect(formatTokenAmount({ mint, baseUnits: 1n })).toBe(
      `0.${'0'.repeat(decimals - 1)}1 ${symbol}`,
    );
  });

  it('reads the network fee in lamports as SOL, with the registry 9 decimals', () => {
    expect(TOKENS.SOL.decimals).toBe(9);
    const diff: BalanceDiff = { movements: [], networkFee: { lamports: 1n, value: null } };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'No tokens leave or arrive. You pay only the network fee: 0.000000001 SOL (price unavailable).',
    );
  });
});
