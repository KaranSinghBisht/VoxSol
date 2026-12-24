import 'server-only';
import { SwapTrade } from '@voxsol/intents';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import {
  ASKS,
  NOT_ASKED,
  NOTE,
  PAUSED,
  SOL_IN_SOL,
  UNSURE,
  Waiting,
  askSummary,
  grantReady,
  refusedAsk,
  solInMoney,
} from './ask-words';
import {
  answered,
  notAnswered,
  structured,
  type ToolContext,
  type ToolDefinition,
} from './tool-kit';

async function askSwap(
  context: ToolContext,
  input: z.output<typeof SwapTrade>,
): Promise<CallToolResult> {
  if (context.deps.agent.appPaused()) return notAnswered(PAUSED);
  if (!grantReady(context)) return notAnswered(NOT_ASKED);
  if (input.from === input.to) return notAnswered(NOT_ASKED);
  if (solInMoney(input.from, input.amount.unit)) return notAnswered(SOL_IN_SOL);
  const summary = askSummary({
    kind: 'swap',
    from: input.from,
    to: input.to,
    token: null,
    amount: input.amount.value,
    unit: input.amount.unit,
    contactEnding: null,
  });
  if (summary === null) return notAnswered(NOT_ASKED);
  const created = await context.deps.agent.createSwap(
    context.userId,
    context.grantId,
    context.clientName,
    { from: input.from, to: input.to, amount: input.amount.value, unit: input.amount.unit },
  );
  if (typeof created === 'string') return refusedAsk(created);
  return structured({
    status: 'waiting',
    id: created.id,
    summary,
    note: NOTE,
    approveUrl: context.walletUrl,
    expiresAt: created.expiresAt,
    secondsLeft: created.secondsLeft,
  });
}

/** `propose_swap`: stores a typed ask. It does not build a transaction or a proposal. */
export const PROPOSE_SWAP: ToolDefinition = {
  name: 'propose_swap',
  scope: 'propose',
  register: (server, context, options) => {
    server.registerTool(
      'propose_swap',
      {
        title: 'Ask for a swap',
        description:
          'Asks the user to approve a swap in the VoxSol app. Give an amount of SOL in SOL; rupees and dollars work for USDC and USDT. Nothing moves. The user has ten minutes to approve it there, and only they can.',
        inputSchema: SwapTrade,
        outputSchema: Waiting,
        annotations: ASKS,
        ...options,
      },
      (input) =>
        answered(context, 'mcp.propose_swap_failed', UNSURE, () => askSwap(context, input)),
    );
  },
};
