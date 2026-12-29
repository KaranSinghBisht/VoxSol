import { ContactName } from '@voxsol/intents';
import * as z from 'zod';

/** More saved contacts than any address book in the beta will hold. */
export const MAX_CONTACTS = 500;

/**
 * What a resolver knows besides the words: the names of the user's saved
 * contacts, as the signed address book stores them. Each must pass
 * `ContactName`, the same rule a send intent's contact passes. Validate it
 * with this schema wherever it enters (an API route, a test fixture).
 */
export const CommandContext = z
  .strictObject({
    contacts: z.array(ContactName).max(MAX_CONTACTS),
  })
  .readonly();

export type CommandContext = z.infer<typeof CommandContext>;
