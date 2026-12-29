import 'server-only';
import { Amount, SendIntent, TOKEN_SYMBOLS } from '@voxsol/intents';
import type { CallToolResult } from '@modelcontextprotocol/server';
import * as z from 'zod';
import {
  ASKS,
  NOT_ASKED,
  NOTE,
  PAUSED,
  SOL_IN_SOL,
  UNSURE,
  UNKNOWN_CONTACT,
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

const SendAsk = z.strictObject({
  token: z.enum(TOKEN_SYMBOLS),
  amount: Amount,
  contact: z.uuid(),
});
type SendAsk = z.output<typeof SendAsk>;

async function askSend(context: ToolContext, input: SendAsk): Promise<CallToolResult> {
  if (context.deps.agent.appPaused()) return notAnswered(PAUSED);
  if (!grantReady(context)) return notAnswered(NOT_ASKED);
  if (solInMoney(input.token, input.amount.unit)) return notAnswered(SOL_IN_SOL);
  const contacts = await context.deps.contacts(context.userId);
  const saved = contacts.find((contact) => contact.id === input.contact);
  if (saved === undefined) return notAnswered(UNKNOWN_CONTACT);
  const parsed = SendIntent.safeParse({
    type: 'send',
    contact: saved.name,
    token: input.token,
    amount: input.amount,
  });
  if (!parsed.success) return notAnswered(NOT_ASKED);
  const created = await context.deps.agent.createSend(
    context.userId,
    context.grantId,
    context.clientName,
    {
      token: parsed.data.token,
      amount: parsed.data.amount.value,
      unit: parsed.data.amount.unit,
      contactId: saved.id,
    },
  );
  if (typeof created === 'string') return refusedAsk(created);
  const summary = askSummary({
    kind: 'send',
    from: null,
    to: null,
    token: parsed.data.token,
    amount: parsed.data.amount.value,
    unit: parsed.data.amount.unit,
    contactEnding: created.contactEnding,
  });
  if (summary === null) return notAnswered(NOT_ASKED);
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

/**
 * `propose_send`: an ask to pay one saved contact, named by the row id from
 * `list_contacts` (`ref`). The stored name is checked and then dropped: the
 * answer says only the address's last four characters.
 */
export const PROPOSE_SEND: ToolDefinition = {
  name: 'propose_send',
  scope: 'propose',
  register: (server, context, options) => {
    server.registerTool(
      'propose_send',
      {
        title: 'Ask for a payment',
        description:
          "Asks the user to approve a payment to a saved contact in the VoxSol app. Pass the contact's ref from list_contacts, never a name. Give an amount of SOL in SOL; rupees and dollars work for USDC and USDT. Nothing moves until the user approves it in the app.",
        inputSchema: SendAsk,
        outputSchema: Waiting,
        annotations: ASKS,
        ...options,
      },
      (input) =>
        answered(context, 'mcp.propose_send_failed', UNSURE, () => askSend(context, input)),
    );
  },
};
