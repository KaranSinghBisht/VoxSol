import { MAX_COMMAND_LENGTH } from '@voxsol/commands';
import { Intent } from '@voxsol/intents';
import * as z from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';

/**
 * POST /api/ask/read: a typed request the rules in this browser could not
 * understand, read by a language model. Shared by the browser and the
 * server: no server-only import here. 404 unless the switch is on
 * (server/ask-config.ts).
 */
export const AskRequest = z.strictObject({
  text: z.string().trim().min(1).max(MAX_COMMAND_LENGTH),
});
export type AskRequest = z.infer<typeof AskRequest>;

/** A typed intent, or a refusal. Only a suggestion: the browser asks before it acts on one. */
export const AskAnswer = z.strictObject({ reading: Intent });
export type AskAnswer = z.infer<typeof AskAnswer>;

/**
 * The kit's codes and this route's own:
 * - ask_daily_limit, ask_budget_spent: the spend guard refused the call
 *   (the user's day, or the app's month), shared with voice;
 * - ask_failed: the model gave no usable answer.
 */
export const ASK_ERRORS = {
  ...KIT_ERRORS,
  ask_daily_limit: 429,
  ask_budget_spent: 429,
  ask_failed: 502,
} as const;
export type AskError = keyof typeof ASK_ERRORS;
