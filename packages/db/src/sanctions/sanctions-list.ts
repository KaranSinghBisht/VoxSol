import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canonicalJson } from '../audit/canonical-json.ts';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, SolanaAddress, StorableText } from '../schemas.ts';

/**
 * The accepted sanctions list, in the shape apps/web/src/features/
 * screening/sanctions-list.ts calls SanctionsList. Not about any user.
 */
const SanctionsListRecord = z.strictObject({
  /** OFAC's publication date, YYYY-MM-DD. */
  publishedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** When the refresh fetched it, in milliseconds since the epoch (the refresh's clock). */
  fetchedAt: z.int().positive(),
  recordCount: z.int().nonnegative(),
  digitalCurrencyAddressCount: z.int().nonnegative(),
  /** Sorted, without duplicates, each a valid 32-byte key. */
  solanaAddresses: z
    .array(SolanaAddress)
    .max(100_000)
    .refine((list) => list.every((address, i) => i === 0 || (list[i - 1] ?? '') < address)),
});

export interface SanctionsListRecord {
  readonly publishedOn: string;
  readonly fetchedAt: number;
  readonly recordCount: number;
  readonly digitalCurrencyAddressCount: number;
  readonly solanaAddresses: readonly string[];
}

/** The download's caching headers, for the next refresh to send back. */
const SanctionsDownload = z.strictObject({
  lastModified: StorableText.max(64).nullable(),
  etag: StorableText.max(256).nullable(),
});

export type SanctionsDownload = z.output<typeof SanctionsDownload>;

export type StoredSanctionsList =
  | { readonly status: 'none' }
  /** The row doesn't match its checksum: something other than writeSanctionsList changed it. */
  | { readonly status: 'damaged' }
  | {
      readonly status: 'ok';
      readonly list: SanctionsListRecord;
      readonly download: SanctionsDownload;
      readonly storedAt: Date;
    };

const ListRow = z.object({
  published_on: z.string(),
  fetched_at: z.date(),
  record_count: z.number(),
  digital_currency_address_count: z.number(),
  solana_addresses: z.array(z.string()),
  last_modified: z.string().nullable(),
  etag: z.string().nullable(),
  checksum: z.instanceof(Buffer),
  stored_at: z.date(),
});

/** SHA-256 over the canonical JSON of everything the row stores, version 1. */
function checksumOf(list: SanctionsListRecord, download: SanctionsDownload): Buffer {
  const content = canonicalJson({ v: 1, ...list, ...download });
  return createHash('sha256').update(content, 'utf8').digest();
}

/** The stored list, checked against its checksum. */
export async function readSanctionsList(db: Queryable): Promise<StoredSanctionsList> {
  return guard(async () => {
    const rows = await db`
      select published_on::text as published_on, fetched_at, record_count,
        digital_currency_address_count, solana_addresses, last_modified, etag, checksum, stored_at
      from voxsol.sanctions_list
    `;
    if (rows[0] === undefined) return { status: 'none' } as const;
    const row = parseRow(ListRow, rows[0]);
    const list = SanctionsListRecord.safeParse({
      publishedOn: row.published_on,
      fetchedAt: row.fetched_at.getTime(),
      recordCount: row.record_count,
      digitalCurrencyAddressCount: row.digital_currency_address_count,
      solanaAddresses: row.solana_addresses,
    });
    const download = { lastModified: row.last_modified, etag: row.etag };
    if (!list.success || !checksumOf(list.data, download).equals(row.checksum)) {
      return { status: 'damaged' } as const;
    }
    return { status: 'ok', list: list.data, download, storedAt: row.stored_at } as const;
  });
}

/** Replaces the stored list, with a checksum over all of it. */
export async function writeSanctionsList(
  db: Queryable,
  list: SanctionsListRecord,
  download: SanctionsDownload = { lastModified: null, etag: null },
): Promise<void> {
  const record = parseInput(SanctionsListRecord, list);
  const headers = parseInput(SanctionsDownload, download);
  const checksum = checksumOf(record, headers);
  await guard(async () => {
    await db`
      insert into voxsol.sanctions_list (
        published_on, fetched_at, record_count, digital_currency_address_count,
        solana_addresses, last_modified, etag, checksum
      ) values (
        ${record.publishedOn}::date, ${new Date(record.fetchedAt)}, ${record.recordCount},
        ${record.digitalCurrencyAddressCount}, ${record.solanaAddresses}::text[],
        ${headers.lastModified}, ${headers.etag}, ${checksum}
      )
      on conflict (id) do update set
        published_on = excluded.published_on, fetched_at = excluded.fetched_at,
        record_count = excluded.record_count,
        digital_currency_address_count = excluded.digital_currency_address_count,
        solana_addresses = excluded.solana_addresses, last_modified = excluded.last_modified,
        etag = excluded.etag, checksum = excluded.checksum, stored_at = voxsol.clock()
    `;
  });
}

/**
 * The store the screening refresh takes (its SanctionsListStore). `read`
 * gives the list, null when there is none, or `{ damaged: true }`, which
 * the screening code's parseStoredList refuses, so a damaged row reads as
 * "cannot say" and the next good refresh replaces it.
 */
export function sanctionsListStore(db: Queryable) {
  return {
    async read(): Promise<unknown> {
      const stored = await readSanctionsList(db);
      if (stored.status === 'none') return null;
      return stored.status === 'ok' ? stored.list : { damaged: true };
    },
    write(list: SanctionsListRecord, download?: SanctionsDownload): Promise<void> {
      return writeSanctionsList(db, list, download);
    },
  };
}
