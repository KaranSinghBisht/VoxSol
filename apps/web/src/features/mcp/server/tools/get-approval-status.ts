import 'server-only';
import { z } from 'zod';
import { READ_ONLY, structured, type ToolDefinition } from './tool-kit';

export const ApprovalStatusOutput = z.strictObject({
  proposals: z.array(z.never()),
  summary: z.literal('No proposals yet.'),
});

/**
 * `get_approval_status`: what became of the proposals this connection
 * made. No connection can make one yet (no propose tool exists), so the
 * answer is always the same; when propose tools come, this reads their
 * proposals and nothing else.
 */
export const GET_APPROVAL_STATUS: ToolDefinition = {
  name: 'get_approval_status',
  scope: 'read',
  register: (server, _context, options) => {
    server.registerTool(
      'get_approval_status',
      {
        title: 'VoxSol approvals',
        description:
          'The status of payments this connection proposed for the user to approve in the VoxSol app. Connections cannot propose payments yet, so there are none.',
        inputSchema: z.strictObject({}),
        outputSchema: ApprovalStatusOutput,
        annotations: READ_ONLY,
        ...options,
      },
      () => structured({ proposals: [], summary: 'No proposals yet.' }),
    );
  },
};
