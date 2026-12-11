import 'server-only';
import { SwapTrade } from '@voxsol/intents';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { QUOTE_NONE, QUOTE_NOTE } from './ask-words';
import {
  READ_ONLY,
  answered,
  notAnswered,
  structured,
  type ToolContext,
  type ToolDefinition,
  type ToolHoldings,
} from './tool-kit';

const QuoteOutput = z.strictObject({
  estimate: z.string().nullable(),
  note: z.string(),
});

type Swap = z.output<typeof SwapTrade>;

function priceOf(holdings: ToolHoldings, symbol: Swap['from']): number | null {
  const token = holdings.tokens.find((item) => item.symbol === symbol);
  if (token === undefined || token.price === null || token.price <= 0) return null;
  return token.price;
}

function converted(
  holdings: ToolHoldings,
  swap: Swap,
  amount: number,
  toPrice: number,
): number | null {
  const { unit } = swap.amount;
  const currency = holdings.currency;
  if (unit === 'token') {
    const fromPrice = priceOf(holdings, swap.from);
    return fromPrice === null ? null : (amount * fromPrice) / toPrice;
  }
  if ((unit === 'inr' && currency === 'INR') || (unit === 'usd' && currency === 'USD')) {
    return amount / toPrice;
  }
  const perUsd = holdings.perUsd;
  if (perUsd === null || perUsd <= 0) return null;
  if (unit === 'usd' && currency === 'INR') return (amount * perUsd) / toPrice;
  if (unit === 'inr' && currency === 'USD') return amount / perUsd / toPrice;
  return null;
}

function figure(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const text = value.toFixed(8).replace(/0+$/u, '').replace(/\.$/u, '');
  return text === '' ? null : text;
}

function estimate(holdings: ToolHoldings, swap: Swap): string | null {
  const toPrice = priceOf(holdings, swap.to);
  const amount = Number(swap.amount.value);
  if (toPrice === null || !Number.isFinite(amount) || amount <= 0) return null;
  const raw = converted(holdings, swap, amount, toPrice);
  return raw === null ? null : figure(raw);
}

async function quote(context: ToolContext, swap: Swap): Promise<CallToolResult> {
  const account = await context.deps.account(context.userId);
  if (account === null || account.wallet === null) return notAnswered(QUOTE_NONE);
  const holdings = await context.deps.holdings(account.wallet, account.currency);
  const estimated = estimate(holdings, swap);
  if (estimated === null) return structured({ estimate: null, note: QUOTE_NONE });
  return structured({ estimate: `${estimated} ${swap.to}`, note: QUOTE_NOTE });
}

/**
 * `get_quote`: an estimate from the portfolio's prices, never a Jupiter
 * order. The app shows the exact minimum before the user approves anything.
 */
export const GET_QUOTE: ToolDefinition = {
  name: 'get_quote',
  scope: 'read',
  register: (server, context, options) => {
    server.registerTool(
      'get_quote',
      {
        title: 'Estimate a swap',
        description:
          "An estimate of a swap from VoxSol's prices. It is an estimate only. The app shows the exact minimum before anything is approved. Nothing moves.",
        inputSchema: SwapTrade,
        outputSchema: QuoteOutput,
        annotations: READ_ONLY,
        ...options,
      },
      (input) => answered(context, 'mcp.quote_failed', QUOTE_NONE, () => quote(context, input)),
    );
  },
};
