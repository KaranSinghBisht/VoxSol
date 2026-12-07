import { createHash } from 'node:crypto';
import type { JsonObject } from '../json.ts';
import { canonicalJson } from './canonical-json.ts';

/** What the first row of every chain links to. */
export const GENESIS_HASH: Buffer = Buffer.alloc(32);

/** The fields of an audit row that its hash covers: all of them but the hash itself. */
export interface AuditLink {
  readonly userId: string;
  /** 1 for a chain's first row, then 2, 3, ... as a decimal string. */
  readonly seq: string;
  readonly kind: string;
  readonly proposalId: string | null;
  readonly createdAt: Date;
  readonly data: JsonObject;
  readonly prevHash: Buffer;
}

/**
 * The exact text that is hashed, version 1: the canonical JSON (RFC 8785)
 * of
 *   {"at":   created_at as ISO 8601 UTC with milliseconds,
 *    "data": the row's data,
 *    "kind": the row's kind,
 *    "prev": the previous row's hash in lower-case hex,
 *    "proposal": the proposal's UUID or null,
 *    "seq":  the sequence number as a decimal string,
 *    "user": the user's UUID in lower case,
 *    "v":    1}
 * The user's ID is inside, so a row can't be moved to another user's chain.
 */
export function auditMessage(link: AuditLink): string {
  return canonicalJson({
    v: 1,
    user: link.userId,
    seq: link.seq,
    kind: link.kind,
    proposal: link.proposalId,
    at: link.createdAt.toISOString(),
    data: link.data,
    prev: link.prevHash.toString('hex'),
  });
}

/** SHA-256 of the message's UTF-8 bytes: the row's hash. */
export function auditHash(link: AuditLink): Buffer {
  return createHash('sha256').update(auditMessage(link), 'utf8').digest();
}
