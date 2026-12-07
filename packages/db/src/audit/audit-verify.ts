import { isJsonObject } from '../json.ts';
import { auditHash, GENESIS_HASH } from './audit-hash.ts';

/** An audit row as stored. */
export interface StoredAuditRow {
  readonly userId: string;
  readonly seq: string;
  readonly kind: string;
  readonly proposalId: string | null;
  readonly createdAt: Date;
  readonly data: unknown;
  readonly prevHash: Buffer;
  readonly hash: Buffer;
}

/**
 * Why a chain is broken at a row: `sequence` (a row is missing or out of
 * order), `link` (it doesn't point at the row before), `data` (its data is
 * not JSON this package writes) or `hash` (its contents don't match its
 * hash: something was changed).
 */
export type AuditBreak = 'sequence' | 'link' | 'data' | 'hash';

export type AuditChainReport =
  | {
      readonly ok: true;
      /** How many rows were checked. */
      readonly length: number;
      /** The last row's hash in hex, or null for an empty chain. */
      readonly head: string | null;
    }
  | {
      readonly ok: false;
      /** How many rows before the break checked out. */
      readonly length: number;
      /** The sequence number of the first row that doesn't. */
      readonly brokenAt: string;
      readonly reason: AuditBreak;
    };

/** Where a walk along the chain has got to. */
export interface ChainPosition {
  readonly length: number;
  readonly prevHash: Buffer;
}

export const CHAIN_START: ChainPosition = { length: 0, prevHash: GENESIS_HASH };

function breakIn(row: StoredAuditRow, at: ChainPosition): AuditBreak | null {
  if (row.seq !== String(at.length + 1)) return 'sequence';
  if (!row.prevHash.equals(at.prevHash)) return 'link';
  if (!isJsonObject(row.data)) return 'data';
  const expected = auditHash({ ...row, data: row.data });
  return expected.equals(row.hash) ? null : 'hash';
}

/**
 * Checks the next rows of a chain, in sequence order, from `at`. Returns
 * the position after them, or the first break.
 */
export function walkAuditRows(
  rows: readonly StoredAuditRow[],
  at: ChainPosition,
): ChainPosition | AuditChainReport {
  let position = at;
  for (const row of rows) {
    const reason = breakIn(row, position);
    if (reason !== null) return { ok: false, length: position.length, brokenAt: row.seq, reason };
    position = { length: position.length + 1, prevHash: row.hash };
  }
  return position;
}
