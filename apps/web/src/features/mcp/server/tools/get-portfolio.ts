import 'server-only';
import { TOKEN_SYMBOLS } from '@voxsol/intents';
import * as z from 'zod';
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

const Tokens = z.array(
  z.strictObject({
    symbol: z.enum(TOKEN_SYMBOLS),
    amount: z.string(),
    value: Money.nullable(),
  }),
);

export const PortfolioOutput = z.strictObject({
  wallet: z.string(),
  currency: z.string(),
  asOf: z.string(),
  pricesUnavailable: z.boolean(),
  /** The wallet and the AI allowance together, as on the screen. */
  total: Money.nullable(),
  /** The wallet's own. */
  tokens: Tokens,
  /** `unavailable`: it couldn't be read, and `total` leaves it out. */
  aiAllowance: z.strictObject({
    state: z.enum(['none', 'unavailable', 'held']),
    value: Money.nullable(),
    tokens: Tokens,
  }),
});
export type PortfolioOutput = z.infer<typeof PortfolioOutput>;

function money(value: number | null): string | null {
  return value === null || !Number.isFinite(value) ? null : value.toFixed(2);
}

function tokensOutput(tokens: readonly TokenHolding[]): z.infer<typeof Tokens> {
  return tokens.map(({ symbol, amount, value }) => ({ symbol, amount, value: money(value) }));
}

/**
 * The portfolio screen's own data, reduced to what a model needs: the
 * wallet masked, each supported token by our own symbol with its exact
 * amount, and values to the cent. The AI allowance is apart, since what is
 * in it can't be sent from the wallet. No mint, no price history, no advice.
 */
export function portfolioOutput(wallet: string, holdings: ToolHoldings): PortfolioOutput {
  const { allowance } = holdings;
  const held = allowance.state === 'held' ? allowance : { value: null, tokens: [] };
  return {
    wallet: masked(wallet),
    currency: holdings.currency,
    asOf: holdings.asOf,
    pricesUnavailable: holdings.pricesUnavailable,
    total: money(holdings.total),
    tokens: tokensOutput(holdings.tokens),
    aiAllowance: {
      state: allowance.state,
      value: money(held.value),
      tokens: tokensOutput(held.tokens),
    },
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
          "The user's VoxSol balances: each supported token's exact amount in their wallet, what their AI allowance holds beside it, and values in the user's currency when prices are available. The total covers both. The wallet address is shortened.",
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
