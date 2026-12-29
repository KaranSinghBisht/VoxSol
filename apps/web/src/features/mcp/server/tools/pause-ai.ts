import 'server-only';
import * as z from 'zod';
import { NOT_PAUSED, PAUSE_SET, STOPS, grantReady } from './ask-words';
import {
  answered,
  notAnswered,
  structured,
  type ToolContext,
  type ToolDefinition,
} from './tool-kit';

const Paused = z.strictObject({ paused: z.literal(true), note: z.string() });

async function pause(context: ToolContext) {
  if (!grantReady(context)) return notAnswered(NOT_PAUSED);
  await context.deps.agent.pause(context.userId);
  return structured({ paused: true, note: PAUSE_SET });
}

/** `pause_ai`: stops new asks until the user lifts it, in the app. This tool has no opposite. */
export const PAUSE_AI: ToolDefinition = {
  name: 'pause_ai',
  scope: 'propose',
  register: (server, context, options) => {
    server.registerTool(
      'pause_ai',
      {
        title: 'Pause AI requests',
        description:
          'Pauses AI requests for this VoxSol account and cancels the ones the user has not opened. Only the user can lift this, in the VoxSol app. Calling it again changes nothing.',
        inputSchema: z.strictObject({}),
        outputSchema: Paused,
        annotations: STOPS,
        ...options,
      },
      () => answered(context, 'mcp.pause_ai_failed', NOT_PAUSED, () => pause(context)),
    );
  },
};
