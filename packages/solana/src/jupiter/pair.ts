import { isSolanaAddress } from '@voxsol/intents/address';
import { U64_MAX } from '@voxsol/intents/base-units';
import { tokenForMint, type TokenSymbol } from '@voxsol/intents/tokens';
import { JupiterError } from './errors';

/** What every swap request names: the pair, the exact input and the wallet. */
export interface SwapRequest {
  /** The mint the user sells. Must be a beta token. */
  readonly inputMint: string;
  /** The mint the user buys. Must be a beta token, not the input. */
  readonly outputMint: string;
  /** The exact input, in the input mint's base units: 1 to 2^64 - 1. */
  readonly amount: bigint;
  /** The wallet that signs and whose balances change. */
  readonly taker: string;
}

/** A beta token by mint and symbol. */
export interface BetaToken {
  readonly mint: string;
  readonly symbol: TokenSymbol;
}

/** The beta token for `mint`, or a 'mint_not_allowed' error. */
export function betaToken(mint: string, where: 'request' | 'response'): BetaToken {
  const symbol = tokenForMint(mint);
  if (symbol === null) throw new JupiterError('mint_not_allowed', { detail: `in the ${where}` });
  return { mint, symbol };
}

/**
 * Checks a request before anything is sent. A mint outside the beta list is
 * 'mint_not_allowed'; anything else wrong is 'invalid_request', since the
 * caller should have resolved the intent first.
 */
export function checkSwapRequest(request: SwapRequest): { input: BetaToken; output: BetaToken } {
  const input = betaToken(request.inputMint, 'request');
  const output = betaToken(request.outputMint, 'request');
  if (input.mint === output.mint) {
    throw new JupiterError('invalid_request', { detail: 'the input and output are the same' });
  }
  if (request.amount <= 0n || request.amount > U64_MAX) {
    throw new JupiterError('invalid_request', { detail: 'the amount is not 1 to 2^64 - 1' });
  }
  if (!isSolanaAddress(request.taker)) {
    throw new JupiterError('invalid_request', { detail: 'the taker is not an address' });
  }
  return { input, output };
}

/**
 * The furthest the guaranteed minimum may sit below the quoted output, in
 * basis points (3%). Jupiter's estimator picks the slippage on /order; a
 * minimum further down than this is refused rather than shown to the user.
 * The beta's pairs (SOL, USDC, USDT) are deep markets.
 */
export const MAX_SLIPPAGE_BPS = 300n;

/** What a quote said about the pair and amounts, whichever endpoint gave it. */
export interface QuotedSwap {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: bigint;
  readonly outAmount: bigint;
  readonly otherAmountThreshold: bigint;
  readonly swapMode?: string | undefined;
}

/** The pair and amounts every quote answer carries, checked against the request. */
export interface CheckedSwap {
  readonly input: BetaToken & { readonly amount: bigint };
  readonly output: BetaToken & { readonly quoted: bigint; readonly minimum: bigint };
}

/**
 * Checks that a quote is for exactly what was asked: the same beta mints,
 * the exact input (ExactIn), and a guaranteed minimum above zero and no
 * higher than the quoted output.
 */
export function checkQuotedSwap(quote: QuotedSwap, request: SwapRequest): CheckedSwap {
  const input = betaToken(quote.inputMint, 'response');
  const output = betaToken(quote.outputMint, 'response');
  if (input.mint !== request.inputMint || output.mint !== request.outputMint) {
    throw new JupiterError('response_mismatch', { detail: 'another pair' });
  }
  if (quote.inAmount !== request.amount) {
    throw new JupiterError('response_mismatch', { detail: 'another input amount' });
  }
  if (quote.swapMode !== undefined && quote.swapMode !== 'ExactIn') {
    throw new JupiterError('response_mismatch', { detail: 'not exact input' });
  }
  const { outAmount, otherAmountThreshold } = quote;
  if (otherAmountThreshold <= 0n || otherAmountThreshold > outAmount) {
    throw new JupiterError('response_mismatch', { detail: 'minimum not within the quote' });
  }
  // (quoted - minimum) / quoted > cap / 10,000, in integers.
  if ((outAmount - otherAmountThreshold) * 10_000n > outAmount * MAX_SLIPPAGE_BPS) {
    throw new JupiterError('slippage_too_high', { detail: 'minimum too far below the quote' });
  }
  return {
    input: { ...input, amount: quote.inAmount },
    output: { ...output, quoted: outAmount, minimum: otherAmountThreshold },
  };
}

/** Builds a query string from fixed names and checked values. */
export function queryString(params: Readonly<Record<string, string>>): string {
  return Object.entries(params)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
}
