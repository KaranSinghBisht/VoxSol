import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { Moment, parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { NewAuditEntry } from './audit-entry.ts';
import { auditHash, GENESIS_HASH } from './audit-hash.ts';
import {
  CHAIN_START,
  walkAuditRows,
  type AuditChainReport,
  type ChainPosition,
  type StoredAuditRow,
} from './audit-verify.ts';

const HeadRow = z.object({ seq: z.string(), hash: z.instanceof(Buffer) });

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
  /** The new row's hash in hex: the chain's new head. */
  readonly hash: string;
}

/**
 * Appends an entry to the user's chain. Under the chain's lock it reads
 * the head, hashes the new row over it and inserts it; the database checks
 * the link again under the same lock, so two requests racing for one user
 * queue up instead of forking the chain. Call it inside the transaction
 * that makes the change it records, so both land or neither does.
 */
export async function appendAudit(
  db: Queryable,
  userId: string,
  entry: NewAuditEntry,
  now: Date,
): Promise<AuditAppend> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewAuditEntry, entry);
  const at = parseInput(Moment, now);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await tx`select voxsol.lock_audit_chain(${id})`;
      const heads = await tx`
        select seq, hash from voxsol.audit_log
        where user_id = ${id}
        order by seq desc
        limit 1
      `;
      const head = heads[0] === undefined ? null : parseRow(HeadRow, heads[0]);
      const seq = head === null ? '1' : String(BigInt(head.seq) + 1n);
      const prevHash = head === null ? GENESIS_HASH : head.hash;
      const link = { userId: id, seq, kind: input.kind, proposalId: input.proposalId };
      const hash = auditHash({ ...link, createdAt: at, data: input.data, prevHash });
      await tx`
        insert into voxsol.audit_log
          (user_id, seq, kind, proposal_id, data, created_at, prev_hash, hash)
        values (
          ${id}, ${seq}, ${input.kind}, ${input.proposalId}, ${tx.json(input.data)},
          ${at}, ${prevHash}, ${hash}
        )
      `;
      return { seq, hash: hash.toString('hex') };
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
 * Walks the user's chain from its first row, recomputing every hash, and
 * reports the first break: a missing or reordered row, a broken link, or
 * a row whose contents no longer match its hash.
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
