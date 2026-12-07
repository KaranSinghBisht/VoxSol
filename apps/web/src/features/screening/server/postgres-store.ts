import 'server-only';
import { sanctionsListStore, type Queryable } from '@voxsol/db';
import type { SanctionsListStore } from '../sanctions-list';

/**
 * The screening list's store on Postgres: @voxsol/db's one-row
 * sanctions_list table. Its checksum makes a damaged row read as
 * `{ damaged: true }`, which parseStoredList refuses, so screening answers
 * "cannot say" and the next good refresh replaces it. A write stores the
 * list, its download stamp and its warnings in one transaction, and never
 * replaces a newer list (recordSanctionsList).
 */
export function postgresSanctionsStore(db: Queryable): SanctionsListStore {
  return sanctionsListStore(db);
}
