import * as z from 'zod';

/**
 * Why a request could not become an action. The model picks one; code turns
 * it into a sentence in the user's language, so the model never writes free text.
 */
export const UNKNOWN_REASONS = [
  'not_understood',
  'unsupported_action',
  'unknown_token',
  'unknown_contact',
  'needs_amount',
  'ambiguous',
] as const;

export const UnknownReason = z
  .enum(UNKNOWN_REASONS)
  .describe(
    'not_understood: the request made no sense. unsupported_action: VoxSol cannot do it. unknown_token: a token that is not supported. unknown_contact: a name that is not a saved contact. needs_amount: an amount is missing. ambiguous: it could mean more than one thing.',
  );

export type UnknownReason = z.infer<typeof UnknownReason>;
