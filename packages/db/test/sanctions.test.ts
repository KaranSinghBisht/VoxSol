import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sanctionsListStore } from '../src/sanctions/record-list.ts';
import {
  readSanctionsList,
  writeSanctionsList,
  type SanctionsListRecord,
} from '../src/sanctions/sanctions-list.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, expectDbError } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function list(count: number, publishedOn = '2026-12-04'): SanctionsListRecord {
  const solanaAddresses = Array.from({ length: count }, (_, i) =>
    address(`sdn-${String(i)}`),
  ).sort();
  return {
    publishedOn,
    fetchedAt: Date.UTC(2026, 11, 7, 3, 17),
    recordCount: 18_210,
    digitalCurrencyAddressCount: 1_204,
    solanaAddresses,
  };
}

/** apps/web/src/features/screening/sanctions-list.ts's SanctionsListStore, as of 8 Dec 2026. */
interface ScreeningStore {
  read(): Promise<unknown>;
  write(
    list: {
      readonly publishedOn: string;
      readonly fetchedAt: number;
      readonly recordCount: number;
      readonly digitalCurrencyAddressCount: number;
      readonly solanaAddresses: readonly string[];
    },
    write: {
      readonly download: { readonly lastModified: string | null; readonly etag: string | null };
      readonly warnings: readonly string[];
    },
  ): Promise<
    | { readonly written: false }
    | {
        readonly written: true;
        readonly memory: 'clear' | 'new' | 'reminder' | 'repeat' | 'no_list';
      }
  >;
}

describe('the sanctions list store', () => {
  it("fits the screening feature's store interface", () => {
    const store: ScreeningStore = sanctionsListStore(database.app);
    expect(typeof store.write).toBe('function');
  });

  it('reads null before the first list, then the list it was given, timed by the database', async () => {
    const store = sanctionsListStore(database.app);
    expect(await store.read()).toBeNull();
    const download = { lastModified: 'Thu, 04 Dec 2026 21:05:11 GMT', etag: '"5f-abc"' };
    expect(await store.write(list(3), { download, warnings: [] })).toEqual({
      written: true,
      memory: 'clear',
    });
    expect(await store.read()).toEqual({ ...list(3), fetchedAt: expect.any(Number) as number });
    const stored = await readSanctionsList(database.app);
    expect(stored).toMatchObject({
      status: 'ok',
      download: { lastModified: 'Thu, 04 Dec 2026 21:05:11 GMT', etag: '"5f-abc"' },
    });
  });

  it('replaces the list whole, and keeps a long one intact', async () => {
    await writeSanctionsList(database.app, list(2_000, '2026-12-05'));
    const stored = await readSanctionsList(database.app);
    expect(stored.status === 'ok' ? stored.list : null).toEqual(list(2_000, '2026-12-05'));
  });

  it('reads a row changed behind its back as damaged, never as a list', async () => {
    await writeSanctionsList(database.app, list(3));
    await database.asOwner(
      (sql) => sql`
        update voxsol.sanctions_list set solana_addresses = solana_addresses[1:2]
      `,
    );
    expect(await readSanctionsList(database.app)).toEqual({ status: 'damaged' });
    expect(await sanctionsListStore(database.app).read()).toEqual({ damaged: true });
    await writeSanctionsList(database.app, list(3));
    expect((await readSanctionsList(database.app)).status).toBe('ok');
  });

  it('refuses unsorted, repeated or invalid addresses and impossible fields', async () => {
    const good = list(3);
    const [a = '', b = ''] = good.solanaAddresses;
    const bad: unknown[] = [
      { ...good, solanaAddresses: [b, a] },
      { ...good, solanaAddresses: [a, a] },
      { ...good, solanaAddresses: ['not an address'] },
      { ...good, publishedOn: '4 Dec 2026' },
      { ...good, fetchedAt: 1.5 },
      { ...good, recordCount: -1 },
      { ...good, extra: true },
    ];
    for (const value of bad) {
      await expectDbError(writeSanctionsList(database.app, value as never), 'invalid_input');
    }
  });
});
