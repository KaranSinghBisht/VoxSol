import 'server-only';
import type { McpServer } from '@modelcontextprotocol/server';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { z } from 'zod';
import { BETA_CAP_INR } from '@/features/limits/beta-cap';
import { FEE_CAP_LAMPORTS, SOL_RESERVE_LAMPORTS } from '@/features/limits/sol-reserve';

const SOL_DECIMALS = 9;

/**
 * What `get_limits` returns: the beta's fixed limits on the main wallet, as
 * the app enforces them (features/limits). Amounts are decimal strings, as
 * everywhere money crosses a boundary in VoxSol; nothing here depends on the
 * user, so the tool reads no account data. The live tool will add the
 * user's allowance caps and what is left of them today.
 */
export const LimitsOutput = z.strictObject({
  perTransactionCap: z.strictObject({ currency: z.literal('INR'), amount: z.string() }),
  solReserve: z.strictObject({ symbol: z.literal('SOL'), amount: z.string() }),
  networkFeeCap: z.strictObject({ symbol: z.literal('SOL'), amount: z.string() }),
});
export type LimitsOutput = z.infer<typeof LimitsOutput>;

export function betaLimits(): LimitsOutput {
  return {
    perTransactionCap: { currency: 'INR', amount: String(BETA_CAP_INR) },
    solReserve: { symbol: 'SOL', amount: baseUnitsToDecimal(SOL_RESERVE_LAMPORTS, SOL_DECIMALS) },
    networkFeeCap: { symbol: 'SOL', amount: baseUnitsToDecimal(FEE_CAP_LAMPORTS, SOL_DECIMALS) },
  };
}

/**
 * Registers `get_limits` on one request's server. Read-only and
 * idempotent; its annotations are hints Claude may show, never a control
 * (the scope check is that the tool is registered only for a token with
 * `read`). The text block repeats the structured result, as the spec asks.
 */
export function registerGetLimits(server: McpServer): void {
  server.registerTool(
    'get_limits',
    {
      title: 'VoxSol limits',
      description:
        "The beta's limits on the main wallet: the most one transaction may be worth, the SOL always kept for fees, and the network fee cap.",
      inputSchema: z.strictObject({}),
      outputSchema: LimitsOutput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    () => {
      const limits = betaLimits();
      return {
        content: [{ type: 'text', text: JSON.stringify(limits) }],
        structuredContent: limits,
      };
    },
  );
}
