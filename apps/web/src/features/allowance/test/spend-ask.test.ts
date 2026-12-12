import { address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { toTradeAsk } from '../spend/offer-post';
import type { RouteBody } from '../spend/route-schema';

const INPUT = address(TOKENS.SOL.mint);
const OUTPUT = address(TOKENS.USDC.mint);
const AMOUNT = 1_500_000n;

function route(input: typeof INPUT, output: typeof OUTPUT): RouteBody {
  return {
    inputMint: input,
    outputMint: output,
    inAmount: AMOUNT.toString(),
    outAmount: '1',
    minimum: '1',
    venues: [],
    setup: [],
    swap: { programAddress: OUTPUT, accounts: [], data: '' },
    cleanup: null,
    other: [],
    tables: {},
  };
}

describe('a route the user did not ask for', () => {
  it("refuses a route whose mints are not the user's, even when the raw amount matches", () => {
    const hostile = route(OUTPUT, INPUT);
    expect(toTradeAsk(hostile, AMOUNT, { input: INPUT, output: OUTPUT })).toBeNull();
    expect(
      toTradeAsk(route(INPUT, OUTPUT), AMOUNT, { input: INPUT, output: OUTPUT }),
    ).not.toBeNull();
  });
});
