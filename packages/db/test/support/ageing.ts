import { expect } from 'vitest';
import type { TestDatabase } from './database.ts';

/** The database's clock now (voxsol.clock(), which every recorded time comes from). */
export async function dbNow(database: TestDatabase): Promise<Date> {
  const rows = await database.app<{ now: Date }[]>`select voxsol.clock() as now`;
  const now = rows[0]?.now;
  if (now === undefined) throw new Error('no clock');
  return now;
}

/** That a recorded time came from the database's clock between two readings of it. */
export function expectBetween(value: Date | null, from: Date, to: Date): void {
  expect(value).not.toBeNull();
  expect(value?.getTime()).toBeGreaterThanOrEqual(from.getTime());
  expect(value?.getTime()).toBeLessThanOrEqual(to.getTime());
}

/**
 * Every time is the database's own, so tests make time pass by moving rows
 * into the past, as the owner. A proposal's transition trigger refuses any
 * update that isn't a move, so it is switched off for that one transaction.
 */
export async function ageProposal(
  database: TestDatabase,
  proposalId: string,
  minutes: number,
): Promise<void> {
  await database.asOwner(async (sql) => {
    await sql`alter table voxsol.proposals disable trigger proposals_check_transition`;
    await sql`
      update voxsol.proposals
      set created_at = created_at - make_interval(secs => ${minutes * 60}),
          expires_at = expires_at - make_interval(secs => ${minutes * 60}),
          status_changed_at = status_changed_at - make_interval(secs => ${minutes * 60})
      where id = ${proposalId}
    `;
    await sql`alter table voxsol.proposals enable trigger proposals_check_transition`;
  });
}

/** Moves an invite's expiry into the past. */
export async function expireInvite(database: TestDatabase, inviteId: string): Promise<void> {
  await database.asOwner(
    (sql) => sql`
      update voxsol.invites
      set created_at = voxsol.clock() - interval '2 days', expires_at = voxsol.clock() - interval '1 second'
      where id = ${inviteId}
    `,
  );
}

/** Moves app log lines with this event this many days into the past. */
export async function ageAppLogs(
  database: TestDatabase,
  event: string,
  days: number,
): Promise<void> {
  await database.asOwner(
    (sql) => sql`
      update voxsol.app_logs set logged_at = logged_at - make_interval(days => ${days})
      where event = ${event}
    `,
  );
}

/** Moves a user's ledger entries this many seconds into the past. */
export async function ageLedger(
  database: TestDatabase,
  signature: string,
  seconds: number,
): Promise<void> {
  await database.asOwner(async (sql) => {
    await sql`alter table voxsol.ledger_entries disable trigger ledger_check_transition`;
    await sql`
      update voxsol.ledger_entries
      set created_at = created_at - make_interval(secs => ${seconds})
      where signature = ${signature}
    `;
    await sql`alter table voxsol.ledger_entries enable trigger ledger_check_transition`;
  });
}
