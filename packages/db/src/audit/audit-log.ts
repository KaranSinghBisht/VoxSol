import { createHmac, randomBytes } from 'node:crypto';
import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { NewAuditEntry, NewTranscript, TranscriptEntry } from './audit-entry.ts';
import {
  CHAIN_START,
  walkAuditRows,
  type AuditChainReport,
  type ChainPosition,
  type StoredAuditRow,
} from './audit-verify.ts';

const AppendedRow = z.object({ seq: z.string(), hash: z.instanceof(Buffer) });

const AuditRow = z
  .object({
    user_id: UserId,
    seq: z.string(),
    kind: z.string(),
    proposal_id: RowId.nullable(),
    created_at: z.date(),
    data: z.unknown(),
    prev_hash: z.instanceof(Buffer),
    hash: z.instanceof(Buffer),
  })
  .transform((row): StoredAuditRow => ({
    userId: row.user_id,
    seq: row.seq,
    kind: row.kind,
    proposalId: row.proposal_id,
    createdAt: row.created_at,
    data: row.data,
    prevHash: row.prev_hash,
    hash: row.hash,
  }));

/** Rows read per query while verifying, so a long chain never sits in memory at once. */
const PAGE_SIZE = 500;

export interface AuditAppend {
  /** The new row's sequence number in the user's chain, as a decimal string. */
  readonly seq: string;
  /**
   * The new row's hash in hex: the chain's new head. Hand it to the user's
   * browser at each approval; a client that remembers the last head it saw
   * can notice if the newest rows are ever deleted or rewritten.
   */
  readonly head: string;
}

type ParsedEntry = z.output<typeof NewAuditEntry> | z.output<typeof TranscriptEntry>;

/** The insert itself: the database writes seq, prev_hash, created_at and hash. */
async function insertEntry(
  db: Queryable,
  userId: string,
  entry: ParsedEntry,
): Promise<AuditAppend> {
  const rows = await db`
    insert into voxsol.audit_log (user_id, kind, proposal_id, data)
    values (${userId}, ${entry.kind}, ${entry.proposalId}, ${db.json(entry.data)})
    returning seq, hash
  `;
  const row = parseRow(AppendedRow, rows[0]);
  return { seq: row.seq, head: row.hash.toString('hex') };
}

/**
 * Appends an entry to the user's chain. The database takes the chain's
 * lock, links the row to the head and hashes it, so two requests for one
 * user queue up instead of forking the chain, and no caller can write a
 * wrong hash. Call it inside the transaction that makes the change it
 * records, so both land or neither does.
 */
export async function appendAudit(
  db: Queryable,
  userId: string,
  entry: NewAuditEntry,
): Promise<AuditAppend> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewAuditEntry, entry);
  return guard(() => insertEntry(db, id, input));
}

/** The user's transcript key, made on first use. */
async function transcriptKey(tx: Tx, userId: string): Promise<Buffer> {
  await tx`
    insert into voxsol.transcript_keys (user_id, key) values (${userId}, ${randomBytes(32)})
    on conflict (user_id) do nothing
  `;
  const rows = await tx`select key from voxsol.transcript_keys where user_id = ${userId}`;
  return parseRow(z.object({ key: z.instanceof(Buffer) }), rows[0]).key;
}

/**
 * Records that a transcript was heard, as HMAC-SHA256 of its text under
 * the user's own random key. The text is never stored. Erasing the user
 * deletes the key, after which the HMAC can't be tested against guesses.
 */
export async function appendTranscript(
  db: Queryable,
  userId: string,
  transcript: NewTranscript,
): Promise<AuditAppend> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewTranscript, transcript);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const key = await transcriptKey(tx, id);
      const hmac = createHmac('sha256', key).update(input.text, 'utf8').digest('hex');
      const entry = parseInput(TranscriptEntry, {
        kind: 'transcript',
        proposalId: input.proposalId,
        data: { hmac, language: input.language, source: input.source },
      });
      return insertEntry(tx, id, entry);
    }),
  );
}

async function readPage(db: Queryable, userId: string, after: number): Promise<StoredAuditRow[]> {
  const rows = await db`
    select user_id, seq, kind, proposal_id, data, created_at, prev_hash, hash
    from voxsol.audit_log
    where user_id = ${userId} and seq > ${String(after)}
    order by seq
    limit ${PAGE_SIZE}
  `;
  return rows.map((row) => parseRow(AuditRow, row));
}

/**
 * Walks the user's chain from its first row, recomputing every hash with
 * this package's own canonical JSON (not the database's), and reports the
 * first break: a missing or reordered row, a broken link, or a row whose
 * contents no longer match its hash.
 */
export async function verifyAuditChain(db: Queryable, userId: string): Promise<AuditChainReport> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    let position: ChainPosition = CHAIN_START;
    for (;;) {
      const rows = await readPage(db, id, position.length);
      const walked = walkAuditRows(rows, position);
      if ('ok' in walked) return walked;
      position = walked;
      if (rows.length < PAGE_SIZE) {
        const head = position.length === 0 ? null : position.prevHash.toString('hex');
        return { ok: true, length: position.length, head };
      }
    }
  });
}
