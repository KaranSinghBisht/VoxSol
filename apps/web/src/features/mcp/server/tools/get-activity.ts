import 'server-only';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS, tokenForMint } from '@voxsol/intents/tokens';
import { z } from 'zod';
import { ACTIVITY_NONE, UNREADABLE } from './ask-words';
import {
  READ_ONLY,
  answered,
  structured,
  type AgentActivityRow,
  type AgentMovement,
  type ToolContext,
  type ToolDefinition,
} from './tool-kit';

const STATUS_WORD = {
  submitted: 'on its way',
  finalized: 'done',
  failed: 'failed',
} as const;

const ActivityOutput = z.strictObject({
  activity: z.array(
    z.strictObject({
      kind: z.enum(['send', 'swap']),
      status: z.enum(['on its way', 'done', 'failed']),
      at: z.string(),
      contactEnding: z.string().nullable(),
      movements: z.array(
        z.strictObject({
          direction: z.enum(['in', 'out']),
          token: z.enum(['SOL', 'USDC', 'USDT']),
          amount: z.string(),
        }),
      ),
    }),
  ),
  summary: z.string(),
});

function movementOf(movement: AgentMovement) {
  const symbol = tokenForMint(movement.mint);
  if (symbol === null) return null;
  return {
    direction: movement.direction,
    token: symbol,
    amount: baseUnitsToDecimal(BigInt(movement.amount), TOKENS[symbol].decimals),
  };
}

function rowOf(row: AgentActivityRow) {
  return {
    kind: row.kind,
    status: STATUS_WORD[row.status],
    at: row.createdAt.toISOString(),
    contactEnding: row.recipientEnding,
    movements: row.movements.flatMap((movement) => {
      const shown = movementOf(movement);
      return shown === null ? [] : [shown];
    }),
  };
}

async function readActivity(context: ToolContext) {
  const rows = await context.deps.agent.activity(context.userId);
  const activity = rows.map(rowOf);
  return structured({
    activity,
    summary: activity.length === 0 ? ACTIVITY_NONE : "The user's latest sends and swaps.",
  });
}

/**
 * `get_activity`: the user's own last sends and swaps. Mints become our
 * symbols. An unknown mint is left out, so its address never reaches the model.
 */
export const GET_ACTIVITY: ToolDefinition = {
  name: 'get_activity',
  scope: 'read',
  register: (server, context, options) => {
    server.registerTool(
      'get_activity',
      {
        title: 'Recent payments',
        description:
          "The user's latest sends and swaps: what moved, and whether it is on its way, done or failed. Contacts are the last four characters of a saved address.",
        inputSchema: z.strictObject({}),
        outputSchema: ActivityOutput,
        annotations: READ_ONLY,
        ...options,
      },
      () => answered(context, 'mcp.activity_failed', UNREADABLE, () => readActivity(context)),
    );
  },
};
