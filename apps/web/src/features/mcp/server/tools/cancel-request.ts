import 'server-only';
import * as z from 'zod';
import { CANCELLED, NOT_CANCELLED, NOT_WAITING, STOPS, TOO_LATE, grantReady } from './ask-words';
import {
  answered,
  notAnswered,
  structured,
  type ToolContext,
  type ToolDefinition,
} from './tool-kit';

const CancelInput = z.strictObject({ id: z.uuid() });
const Cancelled = z.strictObject({ status: z.literal('cancelled'), note: z.string() });

async function cancel(context: ToolContext, id: string) {
  if (!grantReady(context)) return notAnswered(NOT_WAITING);
  const done = await context.deps.agent.cancel(context.userId, context.grantId, id);
  if (done === 'cancelled') return structured({ status: 'cancelled', note: CANCELLED });
  if (done === 'too_late') return notAnswered(TOO_LATE);
  return notAnswered(NOT_WAITING);
}

/** `cancel_request`: cancels one unlinked pending ask. A linked one is too late. */
export const CANCEL_REQUEST: ToolDefinition = {
  name: 'cancel_request',
  scope: 'propose',
  register: (server, context, options) => {
    server.registerTool(
      'cancel_request',
      {
        title: 'Cancel a request',
        description:
          'Cancels one request this connection asked for only while it is still waiting and the user has not opened it in the app. Once the user is deciding it, it is too late and nothing changes. Nothing is sent.',
        inputSchema: CancelInput,
        outputSchema: Cancelled,
        annotations: STOPS,
        ...options,
      },
      ({ id }) =>
        answered(context, 'mcp.cancel_request_failed', NOT_CANCELLED, () => cancel(context, id)),
    );
  },
};
