import 'server-only';
import * as z from 'zod';
import { NONE_YET, UNREADABLE, askSummary, grantReady, plainStatus } from './ask-words';
import {
  READ_ONLY,
  answered,
  structured,
  type AgentStatusRow,
  type ToolContext,
  type ToolDefinition,
} from './tool-kit';

const StatusOutput = z.strictObject({
  requests: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(['swap', 'send']),
      summary: z.string(),
      status: z.string(),
      secondsLeft: z.number().int().nullable(),
    }),
  ),
  summary: z.string(),
});

function shown(row: AgentStatusRow) {
  const summary = askSummary(row);
  if (summary === null) return null;
  return {
    id: row.id,
    kind: row.kind,
    summary,
    status: plainStatus(row),
    secondsLeft: row.secondsLeft,
  };
}

async function readStatus(context: ToolContext) {
  if (!grantReady(context)) {
    return structured({ requests: [], summary: NONE_YET });
  }
  const rows = await context.deps.agent.list(context.userId, context.grantId);
  const requests = rows.flatMap((row) => {
    const item = shown(row);
    return item === null ? [] : [item];
  });
  return structured({
    requests,
    summary:
      requests.length === 0 ? NONE_YET : 'Requests this connection asked the user to approve.',
  });
}

/**
 * `get_approval_status`: the last requests this connection asked for, and
 * where each one stands. Other connections' requests are not here.
 */
export const GET_APPROVAL_STATUS: ToolDefinition = {
  name: 'get_approval_status',
  scope: 'read',
  register: (server, context, options) => {
    server.registerTool(
      'get_approval_status',
      {
        title: 'VoxSol approvals',
        description:
          'The status of requests this connection asked the user to approve in the VoxSol app. It does not list any other connection.',
        inputSchema: z.strictObject({}),
        outputSchema: StatusOutput,
        annotations: READ_ONLY,
        ...options,
      },
      () => answered(context, 'mcp.approval_status_failed', UNREADABLE, () => readStatus(context)),
    );
  },
};
