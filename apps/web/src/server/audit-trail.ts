import 'server-only';
import { appendAudit, type AuditAppend, type NewAuditEntry, type Queryable } from '@voxsol/db';
import type { ServerLog } from '@/observability/server-log';

/**
 * Appends one entry to the user's hash-chained audit log (@voxsol/db),
 * inside the transaction `tx` that makes the change it records, so both
 * commit or neither does. Account entries (first_use, contact_change) hold
 * what the user signed and how screening answered; @voxsol/db's schemas say
 * exactly which fields each kind takes, and refuse anything else.
 */
export type AuditWriter = (tx: Queryable, entry: NewAuditEntry) => Promise<AuditAppend>;

/**
 * The route kit's one audit helper, for one user. After the append it
 * writes a secondary line `audit.<kind>` with our user ID and the entry's
 * sequence number, nothing else: the chain is the record. That line is
 * written before the transaction commits, so a commit that then fails can
 * leave a line naming an entry that isn't in the chain; the chain wins.
 */
export function auditWriterFor(userId: string, logInfo: ServerLog): AuditWriter {
  return async (tx, entry) => {
    const appended = await appendAudit(tx, userId, entry);
    logInfo(`audit.${entry.kind}`, { user: userId, seq: appended.seq });
    return appended;
  };
}
