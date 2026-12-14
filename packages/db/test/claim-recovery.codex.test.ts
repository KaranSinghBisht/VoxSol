import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  claimAllowanceSignature,
  createAgentRequest,
  listInboxRequests,
  listUnpaidAllowanceClaims,
  markAllowancePaid,
  readClaimedAsk,
  readWaitingAsk,
  releaseAllowanceClaim,
  verifyAuditChain,
} from '../src/index.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newUser, signature } from './support/fixtures.ts';
import { ASKED_SWAP, proposeGrant } from './support/grants.ts';

let database: TestDatabase;
const UNITS = '10000000';

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function claim() {
  const { app } = database;
  const { id: user } = await newUser(app);
  const grant = await proposeGrant(app, user);
  const { id } = await createAgentRequest(app, user, {
    ...ASKED_SWAP,
    grantId: grant.id,
    clientName: 'Claude',
  });
  const sig = signature(`first:${id}`);
  expect(await claimAllowanceSignature(app, user, id, sig, UNITS)).toBe('claimed');
  return { user, id, sig };
}

async function paidRows(user: string) {
  const rows = await database.app`
    select kind from voxsol.audit_log where user_id = ${user} and kind = 'allowance_paid'
  `;
  expect((await verifyAuditChain(database.app, user)).ok).toBe(true);
  return rows.length;
}

it('recovers a committed claim and records a repeated settlement once across clients', async () => {
  const { user, id, sig } = await claim();
  const next = database.connectApp();
  expect(await readWaitingAsk(next, user, id)).toBeNull();
  expect(await listInboxRequests(next, user)).toEqual([]);
  expect(await listUnpaidAllowanceClaims(next, user)).toEqual([{ userId: user, signature: sig }]);
  const held = await readClaimedAsk(next, user, sig);
  expect(held).toMatchObject({ id, paid: false, baseUnits: BigInt(UNITS) });
  expect(await claimAllowanceSignature(next, user, id, sig, UNITS)).toBe('already');
  expect(await readClaimedAsk(next, user, sig)).toEqual(held);
  expect(await markAllowancePaid(next, user, sig)).toBe('marked');
  expect(await markAllowancePaid(database.app, user, sig)).toBe('already');
  expect(await releaseAllowanceClaim(next, user, sig, 'absent')).toBe('gone');
  expect(await releaseAllowanceClaim(next, user, sig, 'failed')).toBe('gone');
  expect(await readClaimedAsk(next, user, sig)).toEqual({ ...held, paid: true });
  expect(await listUnpaidAllowanceClaims(next, user)).toEqual([]);
  expect(await paidRows(user)).toBe(1);
});

it('keeps a fresh claim intact when the previous settlement callback arrives late', async () => {
  const { user, id, sig } = await claim();
  const { app } = database;
  expect(await releaseAllowanceClaim(app, user, sig, 'failed')).toBe('released');
  const next = database.connectApp();
  expect(await readWaitingAsk(next, user, id)).toMatchObject({ amount: ASKED_SWAP.amount });
  const retry = signature(`retry:${id}`);
  expect(await claimAllowanceSignature(next, user, id, retry, UNITS)).toBe('claimed');
  expect(await markAllowancePaid(app, user, sig)).toBe('gone');
  expect(await releaseAllowanceClaim(app, user, sig, 'failed')).toBe('gone');
  expect(await readClaimedAsk(app, user, sig)).toBeNull();
  expect(await readClaimedAsk(app, user, retry)).toMatchObject({
    id,
    paid: false,
    baseUnits: BigInt(UNITS),
  });
  expect(await paidRows(user)).toBe(0);
  expect(await markAllowancePaid(next, user, retry)).toBe('marked');
  expect(await paidRows(user)).toBe(1);
});

it('rolls back the paid mark and audit together and can finish on a new connection', async () => {
  const { user, sig } = await claim();
  await expect(
    database.app.begin(async (tx) => {
      expect(await markAllowancePaid(tx, user, sig)).toBe('marked');
      throw new Error('cancel outer transaction');
    }),
  ).rejects.toThrow('cancel outer transaction');
  const next = database.connectApp();
  expect(await readClaimedAsk(next, user, sig)).toMatchObject({ paid: false });
  expect(await paidRows(user)).toBe(0);
  expect(await markAllowancePaid(next, user, sig)).toBe('marked');
  expect(await paidRows(user)).toBe(1);
});
