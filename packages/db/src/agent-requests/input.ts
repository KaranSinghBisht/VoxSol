import { AMOUNT_UNITS, DecimalAmount, TOKEN_SYMBOLS } from '@voxsol/intents';
import * as z from 'zod';
import { isStorableText, RowId } from '../schemas.ts';

export const AGENT_KINDS = ['swap', 'send'] as const;
export const AGENT_STATUSES = ['pending', 'declined', 'cancelled', 'expired'] as const;
export const PAUSE_SETTERS = ['user', 'client'] as const;

/** The registered client's name, copied onto the request so it survives a pruned grant. */
const ClientName = z.string().min(1).max(64).refine(isStorableText);

const Shared = {
  amount: DecimalAmount,
  unit: z.enum(AMOUNT_UNITS),
  grantId: RowId,
  clientName: ClientName,
};

/** What Claude asked, and which live connection asked it. No names and no free text. */
export const NewAgentRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('swap'),
    from: z.enum(TOKEN_SYMBOLS),
    to: z.enum(TOKEN_SYMBOLS),
    ...Shared,
  }),
  z.strictObject({
    kind: z.literal('send'),
    token: z.enum(TOKEN_SYMBOLS),
    contactId: RowId,
    ...Shared,
  }),
]);
export type NewAgentRequest = z.input<typeof NewAgentRequest>;

/**
 * The plan a proposal was built from, compared to the request before they are
 * linked. Amounts match as exact strings. A send matches the contact id the
 * plan resolved, never a contact name.
 */
export const AgentRequestMatch = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('swap'),
    from: z.enum(TOKEN_SYMBOLS),
    to: z.enum(TOKEN_SYMBOLS),
    amount: DecimalAmount,
    unit: z.enum(AMOUNT_UNITS),
  }),
  z.strictObject({
    kind: z.literal('send'),
    token: z.enum(TOKEN_SYMBOLS),
    amount: DecimalAmount,
    unit: z.enum(AMOUNT_UNITS),
    contactId: RowId,
  }),
]);
export type AgentRequestMatch = z.output<typeof AgentRequestMatch>;
