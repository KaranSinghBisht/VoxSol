import type { Intent } from '@voxsol/intents';

/**
 * Which screen a heard command is handed off to, from the parser's own
 * result, never from the transcript: a send goes to Send, a swap to Swap,
 * and anything else (a quote, a price, a balance question, a cancel, a
 * refusal) goes to neither, so the voice section offers no button.
 */
export type CommandTarget = 'send' | 'swap';

export function commandTarget(intent: Intent): CommandTarget | null {
  if (intent.type === 'send') return 'send';
  if (intent.type === 'swap') return 'swap';
  return null;
}
