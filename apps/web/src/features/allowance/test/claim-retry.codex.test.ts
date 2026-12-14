import { address } from '@solana/kit';
import { createAgentRequest, readClaimedAsk, readWaitingAsk } from '@voxsol/db';
import { proposeGrant } from '@voxsol/db/testing';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { base58Of } from '@/features/signing/wire-fields';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { addressOf, onboardedUser } from '@/server/test/support/test-wallet';
import { runClaim } from '../server/claim-decide';
import { provePaidAsk } from '../server/landed-read';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

async function ask(byte: number) {
  const root = addressOf(byte);
  const { id: user } = await onboardedUser(database.app, `did:privy:${root.slice(0, 20)}`, root);
  const grant = await proposeGrant(database.app, user);
  const { id: requestId } = await createAgentRequest(database.app, user, {
    grantId: grant.id,
    clientName: 'Claude',
    kind: 'swap',
    from: 'USDC',
    to: 'USDT',
    amount: '1',
    unit: 'token',
  });
  const signature = base58Of(new Uint8Array(64).fill(byte));
  return { root, user, input: { requestId, signature, baseUnits: '1000000', sol: null } };
}

it('distinguishes an overlapping read from a fresh retry after the claim committed', async () => {
  const { app } = database;
  const other = database.connectApp();
  const { user, input } = await ask(8);
  const result = await runClaim(app, user, {}, input, async (db, id, requestId) => {
    const snapshot = await readWaitingAsk(db, id, requestId);
    expect(await runClaim(other, user, {}, input)).toBe('claimed');
    return snapshot;
  });
  expect(result).toBe('already');
  expect(await runClaim(app, user, {}, input)).toBe('request_gone');
  expect(await readClaimedAsk(app, user, input.signature)).toMatchObject({
    id: input.requestId,
    baseUnits: 1_000_000n,
    paid: false,
  });
});

it('finishes a missing proof later at the clock boundary and skips a redundant read', async () => {
  const { app } = database;
  const { user, input, root } = await ask(9);
  expect(await runClaim(app, user, {}, input)).toBe('claimed');
  const { signature } = input;
  const options = { apiKey: 'local' };
  const pending = await provePaidAsk(app, user, signature, options, () => Promise.resolve(null));
  expect(pending).toBe('unproven');
  const other = database.connectApp();
  const held = await readClaimedAsk(other, user, signature);
  if (!held) throw new Error('Missing claim');
  expect(held.paid).toBe(false);
  const owner = addressOf(10);
  const read = vi.fn(() =>
    Promise.resolve({
      succeeded: true,
      root,
      swigWallet: owner,
      blockTime: Math.floor(held.claimedAt.getTime() / 1000) - 120,
      tokens: [
        { owner, mint: address(TOKENS.USDC.mint), delta: -1_000_000n },
        { owner, mint: address(TOKENS.USDT.mint), delta: 998_000n },
      ],
      sol: [],
    }),
  );
  expect(await provePaidAsk(other, user, signature, options, read)).toBe('marked');
  expect(await provePaidAsk(app, user, signature, options, read)).toBe('already');
  expect(read).toHaveBeenCalledExactlyOnceWith(options, signature);
  expect(await readClaimedAsk(app, user, signature)).toEqual({ ...held, paid: true });
});
