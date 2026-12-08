import 'server-only';
import { TOKEN_SYMBOLS } from '@voxsol/intents';
import { z } from 'zod';
import type { TokenHolding } from '@/features/portfolio/holdings';
import {
  answered,
  masked,
  notAnswered,
  READ_ONLY,
  structured,
  type ToolContext,
  type ToolDefinition,
  type ToolHoldings,
} from './tool-kit';

/** A value in the user's currency, to the cent: the screen rounds the same way. */
const Money = z.string().regex(/^\d+\.\d{2}$/);

export const PortfolioOutput = z.strictObject({
  wallet: z.string(),
  currency: z.string(),
  asOf: z.string(),
  pricesUnavailable: z.boolean(),
  total: Money.nullable(),
  tokens: z.array(
    z.strictObject({
      symbol: z.enum(TOKEN_SYMBOLS),
      amount: z.string(),
      value: Money.nullable(),
    }),
  ),
});
export type PortfolioOutput = z.infer<typeof PortfolioOutput>;

function money(value: number | null): string | null {
  return value === null || !Number.isFinite(value) ? null : value.toFixed(2);
}

/**
 * The portfolio screen's own data, reduced to what a model needs: the
 * wallet masked, each supported token by our own symbol with its exact
 * amount, and values to the cent. No mint, no price history, no advice.
 */
export function portfolioOutput(wallet: string, holdings: ToolHoldings): PortfolioOutput {
  return {
    wallet: masked(wallet),
    currency: holdings.currency,
    asOf: holdings.asOf,
    pricesUnavailable: holdings.pricesUnavailable,
    total: money(holdings.total),
    tokens: holdings.tokens.map((token: TokenHolding) => ({
      symbol: token.symbol,
      amount: token.amount,
      value: money(token.value),
    })),
  };
}

async function readPortfolio(context: ToolContext) {
  const account = await context.deps.account(context.userId);
  if (account === null || account.wallet === null) {
    return notAnswered('This VoxSol account has no wallet yet.');
  }
  const holdings = await context.deps.holdings(account.wallet, account.currency);
  return structured(portfolioOutput(account.wallet, holdings));
}

/** `get_portfolio`: the token's user's own balances; it takes no input, so no address can be asked about. */
export const GET_PORTFOLIO: ToolDefinition = {
  name: 'get_portfolio',
  scope: 'read',
  register: (server, context, options) => {
    server.registerTool(
      'get_portfolio',
      {
        title: 'VoxSol balances',
        description:
          "The user's VoxSol wallet balances: each supported token's exact amount, and its value in the user's currency when prices are available. The wallet address is shortened.",
        inputSchema: z.strictObject({}),
        outputSchema: PortfolioOutput,
        annotations: READ_ONLY,
        ...options,
      },
      () =>
        answered(
          context,
          'mcp.portfolio_failed',
          'Balances are not available right now. Try again in a minute.',
          () => readPortfolio(context),
        ),
    );
  },
};
