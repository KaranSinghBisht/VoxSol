import { address } from '@solana/kit';
import type { AllowanceView, TokenView } from '@voxsol/allowance';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { TRADE_EXCLUDED_DEXES, TRADE_MAX_ACCOUNTS } from '@voxsol/allowance';
import { SOL_RATE_MARGIN_BPS, STABLE_RATE_MARGIN_BPS } from '@/features/swap/bounds';
import { spendBaseUnits } from '../spend/amounts';
import { spendLeft } from '../spend/left-lines';
import { excludedNext } from '../spend/retry';
import { DOLLAR_SLIPPAGE_BPS, routeAsk, SOL_SLIPPAGE_BPS } from '../spend/route-ask';
import { RouteRequest } from '../spend/route-schema';

const USDC = address(TOKENS.USDC.mint);
const SOL = address(TOKENS.SOL.mint);
const TAKER = address(TOKENS.USDT.mint);
const ASK = {
  inputMint: USDC,
  outputMint: SOL,
  amount: '1500000',
  taker: TAKER,
};

function token(mint: typeof USDC, leftNow: bigint, total: bigint | null): TokenView {
  return { mint, window: null, total, leftNow, risesAt: null };
}

function view(roles: AllowanceView['roles']): AllowanceView {
  return {
    root: TAKER,
    rentClaimer: null,
    nextRoleId: roles.length,
    roles,
    tailKinds: [],
    slot: 1n,
  };
}

describe('a route request', () => {
  it('refuses a fee, a payer, or a tip', () => {
    expect(RouteRequest.safeParse(ASK).success).toBe(true);
    expect(RouteRequest.safeParse({ ...ASK, platformFeeBps: 1 }).success).toBe(false);
    expect(RouteRequest.safeParse({ ...ASK, payer: TAKER }).success).toBe(false);
    expect(RouteRequest.safeParse({ ...ASK, tipAmount: '1' }).success).toBe(false);
  });

  it('asks for the compiled account cap and the three exchanges, with no fee fields', () => {
    const built = routeAsk(RouteRequest.parse(ASK));
    expect(built.wrapAndUnwrapSol).toBe(false);
    expect(built.maxAccounts).toBe(TRADE_MAX_ACCOUNTS);
    expect(built.excludeDexes).toEqual([...TRADE_EXCLUDED_DEXES]);
    expect(built).not.toHaveProperty('platformFeeBps');
    expect(built).not.toHaveProperty('payer');
    expect(built).not.toHaveProperty('tipAmount');
  });

  it('names its slippage, well inside what the browser allows a price to be off by', () => {
    const slippage = (inputMint: string, outputMint: string) =>
      routeAsk(RouteRequest.parse({ ...ASK, inputMint, outputMint })).slippageBps;
    expect(slippage(USDC, SOL)).toBe(50);
    expect(slippage(SOL, USDC)).toBe(50);
    expect(slippage(USDC, TOKENS.USDT.mint)).toBe(10);
    expect(slippage(TOKENS.USDT.mint, USDC)).toBe(10);
    // Honest quotes sit up to 20 below the market themselves.
    expect(DOLLAR_SLIPPAGE_BPS + 20).toBeLessThanOrEqual(Number(STABLE_RATE_MARGIN_BPS));
    expect(SOL_SLIPPAGE_BPS + 50).toBeLessThanOrEqual(Number(SOL_RATE_MARGIN_BPS));
  });

  it('retries a failed simulation twice and then stops', () => {
    expect(excludedNext(['Meteora'], [], 0)).toEqual(['Meteora']);
    expect(excludedNext(['Meteora'], ['Meteora'], 1)).toBeNull();
    expect(excludedNext(['Orca'], [], 2)).toBeNull();
  });
});

describe('what the form would spend', () => {
  it('reads a token amount and refuses a dollar amount of SOL', () => {
    expect(spendBaseUnits('USDC', '1.5', 'token', null, null)).toBe(1_500_000n);
    expect(spendBaseUnits('SOL', '1', 'token', null, null)).toBe(1_000_000_000n);
    expect(spendBaseUnits('SOL', '1', 'usd', null, null)).toBeNull();
  });

  it('lists each role token on its own and skips the root', () => {
    const lines = spendLeft(
      view([
        {
          id: 0,
          authorityType: 0,
          authority: TAKER,
          programs: [],
          tokens: [token(USDC, 9_000_000n, 9_000_000n)],
          contacts: [],
          otherPermissions: [],
        },
        {
          id: 1,
          authorityType: 0,
          authority: TAKER,
          programs: [],
          tokens: [token(USDC, 3n, 9n), token(SOL, 4n, null)],
          contacts: [],
          otherPermissions: [],
        },
      ]),
    );
    expect(lines.map((line) => [line.roleId, line.symbol, line.today.leftNow, line.total])).toEqual(
      [
        [1, 'USDC', 3n, 9n],
        [1, 'SOL', 4n, null],
      ],
    );
  });
});
