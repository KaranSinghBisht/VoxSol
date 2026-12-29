import { AMOUNT_UNITS, DecimalAmount, TOKEN_SYMBOLS } from '@voxsol/intents';
import * as z from 'zod';
import { Base58Address } from '@/features/signing/wire-fields';

const Token = z.enum(TOKEN_SYMBOLS).nullable();

/**
 * One waiting ask, as GET /api/agent sends it. The amount stays the exact
 * string (so "10" is not "10.0"). An unknown field fails the whole answer.
 */
export const InboxRequestBody = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['swap', 'send']),
  from: Token,
  to: Token,
  token: Token,
  amount: DecimalAmount,
  unit: z.enum(AMOUNT_UNITS),
  contactId: z.uuid().nullable(),
  contactName: z.string().min(1).max(64).nullable(),
  contactAddress: Base58Address.nullable(),
  clientName: z.string().min(1).max(64),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  secondsLeft: z.number().int().nonnegative().max(86_400),
});
export type InboxRequestBody = z.output<typeof InboxRequestBody>;

/** GET /api/agent. `paused` is "app" only when the app pause wins. */
export const InboxBody = z.strictObject({
  paused: z.enum(['app', 'user', 'client']).nullable(),
  canAsk: z.boolean(),
  requests: z.array(InboxRequestBody).max(20),
});
export type InboxBody = z.output<typeof InboxBody>;

/** The inbox, or null when the answer is not the shape the route sends. */
export function readInbox(body: unknown): InboxBody | null {
  const parsed = InboxBody.safeParse(body);
  return parsed.success ? parsed.data : null;
}
