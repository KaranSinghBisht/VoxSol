import 'server-only';
import { logServerInfo, type LogValue } from '@/observability/server-log';

/**
 * One fact for a user's audit trail: what the user did and what the server
 * decided, as a fixed event name and a few short fixed fields (versions,
 * times, change numbers, outcomes such as a screening answer). Never an
 * address, a signature, a contact's name, a token or text from a request.
 */
export interface AuditFact {
  /** Lower case words joined by `_`, such as `first_use`; the line's event is `audit.<event>`. */
  readonly event: string;
  readonly fields: Readonly<Record<string, LogValue>>;
}

/** Records one fact about one user, named by our own user ID (a UUID), never the Privy ID. */
export type AuditSink = (userId: string, fact: AuditFact) => void;

const EVENT = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * The one way a route records an audit fact. Today it is a line of the
 * server log, which keeps it in the database's app_logs for 180 days
 * (server/README.md): the hash-chained audit_log of @voxsol/db only takes a
 * proposal's kinds (intent, simulation, approval, signature, transcript,
 * outcome), enforced by its table and its schemas, so it has no kind for an
 * account fact yet. When it gains one, this sink moves there and nothing
 * that calls it changes. The user's ID goes last, so no field can replace it.
 * A malformed event name is our bug: it is logged as such, never dropped.
 */
export const appLogAudit: AuditSink = (userId, fact) => {
  const event = EVENT.test(fact.event) ? fact.event : 'invalid_event';
  logServerInfo(`audit.${event}`, { ...fact.fields, user: userId });
};
