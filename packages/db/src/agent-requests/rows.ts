import { AMOUNT_UNITS, TOKEN_SYMBOLS } from '@voxsol/intents';
import * as z from 'zod';
import { PROPOSAL_STATUSES } from '../proposals/proposal-input.ts';
import { RowId, SolanaAddress, UserId } from '../schemas.ts';
import { AGENT_KINDS, AGENT_STATUSES } from './input.ts';

/** A request row as stored. Times are the database clock's. */
export const AgentRequestRow = z
  .object({
    id: RowId,
    user_id: UserId,
    grant_id: RowId.nullable(),
    client_name: z.string(),
    kind: z.enum(AGENT_KINDS),
    from_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    to_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    token_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    amount: z.string(),
    unit: z.enum(AMOUNT_UNITS),
    contact_id: RowId.nullable(),
    proposal_id: RowId.nullable(),
    status: z.enum(AGENT_STATUSES),
    created_at: z.date(),
    expires_at: z.date(),
  })
  .transform((row) => ({
    id: row.id,
    userId: row.user_id,
    grantId: row.grant_id,
    clientName: row.client_name,
    kind: row.kind,
    fromSymbol: row.from_symbol,
    toSymbol: row.to_symbol,
    tokenSymbol: row.token_symbol,
    amount: row.amount,
    unit: row.unit,
    contactId: row.contact_id,
    proposalId: row.proposal_id,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }));

export type AgentRequest = z.output<typeof AgentRequestRow>;

/** The columns a link compares, plus whether the database still calls it waiting. */
export const LinkableRow = z.object({
  kind: z.enum(AGENT_KINDS),
  from_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
  to_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
  token_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
  amount: z.string(),
  unit: z.enum(AMOUNT_UNITS),
  contact_id: RowId.nullable(),
  proposal_id: RowId.nullable(),
  allowance_signature: z.string().nullable(),
  allowance_paid_at: z.date().nullable(),
  status: z.enum(AGENT_STATUSES),
  in_time: z.boolean(),
  open: z.boolean(),
});

/** id and kind, for an audit entry that records a move and nothing else. */
export const MovedRow = z.object({ id: RowId, kind: z.enum(AGENT_KINDS) });

const Fields = {
  id: RowId,
  kind: z.enum(AGENT_KINDS),
  from_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
  to_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
  token_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
  amount: z.string(),
  unit: z.enum(AMOUNT_UNITS),
  contact_id: RowId.nullable(),
  client_name: z.string(),
  created_at: z.date(),
  expires_at: z.date(),
};

/** A pending unlinked request for the signed-in app, with the contact as stored. */
export const InboxRow = z
  .object({
    ...Fields,
    contact_name: z.string().nullable(),
    contact_address: SolanaAddress.nullable(),
    seconds_left: z.number().int().nonnegative(),
  })
  .transform((row) => ({
    id: row.id,
    kind: row.kind,
    from: row.from_symbol,
    to: row.to_symbol,
    token: row.token_symbol,
    amount: row.amount,
    unit: row.unit,
    contactId: row.contact_id,
    contactName: row.contact_name,
    contactAddress: row.contact_address,
    clientName: row.client_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    secondsLeft: row.seconds_left,
  }));

export type InboxRequest = z.output<typeof InboxRow>;

/**
 * One of this connection's requests, for the model. The contact is the last
 * four characters of the saved address, never the name and never the address.
 */
export const GrantRequestRow = z
  .object({
    id: RowId,
    kind: z.enum(AGENT_KINDS),
    from_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    to_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    token_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    amount: z.string(),
    unit: z.enum(AMOUNT_UNITS),
    status: z.enum(AGENT_STATUSES),
    seconds_left: z.number().int().nonnegative().nullable(),
    contact_ending: z.string().length(4).nullable(),
    proposal_status: z.enum(PROPOSAL_STATUSES).nullable(),
    allowance_paid: z.boolean(),
    allowance_claimed: z.boolean(),
  })
  .transform((row) => ({
    id: row.id,
    kind: row.kind,
    from: row.from_symbol,
    to: row.to_symbol,
    token: row.token_symbol,
    amount: row.amount,
    unit: row.unit,
    status: row.status,
    secondsLeft: row.seconds_left,
    contactEnding: row.contact_ending,
    proposalStatus: row.proposal_status,
    allowancePaid: row.allowance_paid,
    allowanceClaimed: row.allowance_claimed,
  }));

export type GrantRequest = z.output<typeof GrantRequestRow>;
