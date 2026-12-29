import 'server-only';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import * as z from 'zod';
import { BETA_CAP_INR } from '@/features/limits/beta-cap';
import { FEE_CAP_LAMPORTS, SOL_RESERVE_LAMPORTS } from '@/features/limits/sol-reserve';
import { READ_ONLY, structured, type ToolDefinition } from './tool-kit';

const SOL_DECIMALS = 9;

/**
 * What `get_limits` returns: the beta's fixed limits on the main wallet, as
 * the app enforces them (features/limits). Amounts are decimal strings, as
 * everywhere money crosses a boundary in VoxSol; nothing here depends on the
 * user, so the tool reads no account data. The user's allowance caps join
 * it when the allowance lane wires them to the server.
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

/** `get_limits`: read-only and idempotent, with nothing from the request in its answer. */
export const GET_LIMITS: ToolDefinition = {
  name: 'get_limits',
  scope: 'read',
  register: (server, _context, options) => {
    server.registerTool(
      'get_limits',
      {
        title: 'VoxSol limits',
        description:
          "The beta's limits on the main wallet: the most one transaction may be worth, the SOL always kept for fees, and the network fee cap.",
        inputSchema: z.strictObject({}),
        outputSchema: LimitsOutput,
        annotations: READ_ONLY,
        ...options,
      },
      () => structured(betaLimits()),
    );
  },
};
