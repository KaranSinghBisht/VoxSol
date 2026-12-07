import { inTransaction, verifyAuditChain } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { base58Of } from '@/features/signing/wire-fields';
import type { ServerLog } from '@/observability/server-log';
import { auditWriterFor } from '../audit-trail';
import { auditOf } from './support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from './support/test-database';
import { addressOf, onboardedUser, throwawayWallet } from './support/test-wallet';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const ENTRY = {
  kind: 'contact_change',
  proposalId: null,
  data: {
    decision: 'stored',
    changeNumber: '1',
    action: 'add',
    address: addressOf(61),
    bookHash: 'd'.repeat(64),
    signedAt: '2026-12-07T10:00:00.000Z',
    signature: base58Of(new Uint8Array(64).fill(9)),
    screening: null,
    screeningNote: null,
  },
} as const;

describe('auditWriterFor', () => {
  it('appends to the hash-chained log in the transaction, then logs only the user and sequence', async () => {
    const wallet = await throwawayWallet();
    const user = await onboardedUser(database.app, 'did:privy:audittrail1', wallet.address);
    const logInfo = vi.fn<ServerLog>();
    const appended = await auditWriterFor(user.id, logInfo)(database.app, ENTRY);
    expect((await auditOf(database.app, user.id)).map((row) => row.kind)).toEqual([
      'contact_change',
    ]);
    expect((await verifyAuditChain(database.app, user.id)).ok).toBe(true);
    expect(logInfo).toHaveBeenCalledExactlyOnceWith('audit.contact_change', {
      user: user.id,
      seq: appended.seq,
    });
  });

  it('leaves no entry when its transaction rolls back', async () => {
    const wallet = await throwawayWallet();
    const user = await onboardedUser(database.app, 'did:privy:audittrail2', wallet.address);
    const write = auditWriterFor(user.id, vi.fn<ServerLog>());
    await inTransaction(database.app, async (tx) => {
      await write(tx, ENTRY);
      throw new Error('roll back');
    }).catch(() => undefined);
    expect(await auditOf(database.app, user.id)).toEqual([]);
  });
});
