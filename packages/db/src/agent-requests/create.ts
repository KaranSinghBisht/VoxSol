import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { NewAgentRequest } from './input.ts';
import { AgentRequestRow, type AgentRequest } from './rows.ts';

/** A request just stored. `contactEnding` is the address's last four characters. */
export interface CreatedAgentRequest {
  readonly id: string;
  readonly expiresAt: Date;
  readonly contactEnding: string | null;
  /** Whole seconds until expires_at, by the database clock. Never the server's clock. */
  readonly secondsLeft: number;
}

type RequestInput = z.output<typeof NewAgentRequest>;

function columns(input: RequestInput) {
  if (input.kind === 'swap') {
    return { from: input.from, to: input.to, token: null, contactId: null };
  }
  return { from: null, to: null, token: input.token, contactId: input.contactId };
}

/** The audit payload. A missing grant here is our bug: the insert trigger requires one. */
function askedOf(row: AgentRequest) {
  if (row.grantId === null) throw new DbError('invalid_input');
  return {
    requestId: row.id,
    requestKind: row.kind,
    from: row.fromSymbol,
    to: row.toSymbol,
    token: row.tokenSymbol,
    amount: row.amount,
    unit: row.unit,
    contactId: row.contactId,
    grantId: row.grantId,
  };
}

const SecondsLeft = z.object({ seconds_left: z.number().int().nonnegative() });

async function writeRequest(
  tx: Tx,
  userId: string,
  input: RequestInput,
): Promise<{ request: AgentRequest; secondsLeft: number }> {
  const fields = columns(input);
  const rows = await tx`
    insert into voxsol.agent_requests (
      user_id, grant_id, client_name, kind, from_symbol, to_symbol, token_symbol,
      amount, unit, contact_id
    ) values (
      ${userId}, ${input.grantId}, ${input.clientName}, ${input.kind},
      ${fields.from}, ${fields.to}, ${fields.token}, ${input.amount}, ${input.unit},
      ${fields.contactId}
    )
    returning *, floor(extract(epoch from (expires_at - voxsol.clock())))::int as seconds_left
  `;
  return {
    request: parseRow(AgentRequestRow, rows[0]),
    secondsLeft: parseRow(SecondsLeft, rows[0]).seconds_left,
  };
}

async function endingOf(tx: Tx, userId: string, contactId: string): Promise<string> {
  const rows = await tx`
    select right(address, 4) as ending from voxsol.contacts
    where id = ${contactId} and user_id = ${userId}
  `;
  return parseRow(z.object({ ending: z.string().length(4) }), rows[0]).ending;
}

async function refuseIfDeleting(tx: Tx, userId: string): Promise<void> {
  const rows = await tx`
    select deletion_requested_at is not null as deleting
    from voxsol.users where id = ${userId}
  `;
  const row = parseRow(z.object({ deleting: z.boolean() }), rows[0]);
  if (row.deleting) throw new DbError('deletion_requested');
}

async function insertRequest(
  tx: Tx,
  userId: string,
  input: RequestInput,
): Promise<CreatedAgentRequest> {
  if (input.kind === 'swap' && input.from === input.to) throw new DbError('invalid_input');
  await refuseIfDeleting(tx, userId);
  const written = await writeRequest(tx, userId, input);
  const row = written.request;
  await appendAudit(tx, userId, { kind: 'agent_request', proposalId: null, data: askedOf(row) });
  const contactEnding = row.contactId === null ? null : await endingOf(tx, userId, row.contactId);
  return { id: row.id, expiresAt: row.expiresAt, contactEnding, secondsLeft: written.secondsLeft };
}

/**
 * Stores one request for ten minutes by the database clock, with its audit
 * entry in the same transaction. The database refuses a fourth unlinked
 * pending request, an eleventh in an hour, a pause, a grant that is not this
 * user's live propose connection, and a send to a removed contact. It does
 * not create a proposal.
 */
export async function createAgentRequest(
  db: Queryable,
  userId: string,
  request: NewAgentRequest,
): Promise<CreatedAgentRequest> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewAgentRequest, request);
  return guard(() => inTransaction(db, (tx) => insertRequest(tx, id, input)));
}
