import { acceptTerms } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditOf,
  embeddedSolana,
  newPrivyUserId,
  read,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { signedAt } from '@/server/test/support/screening';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { throwawayWallet } from '@/server/test/support/test-wallet';
import { firstUseSetup, statement, stored } from './first-use-helpers';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const UNVERIFIED = [403, { error: 'identity_unverified' }, 'no-store'];
const DONE = [200, { onboarding: 'done' }, 'no-store'];

describe('the identity token names exactly one embedded Solana wallet', () => {
  it('refuses a token that lists a second wallet claiming to be embedded, even the posted one', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet, linked] = [
      newPrivyUserId(),
      await throwawayWallet(),
      await throwawayWallet(),
    ];
    for (const accounts of [
      [embeddedSolana(wallet.address), embeddedSolana(linked.address)],
      [embeddedSolana(linked.address), embeddedSolana(wallet.address)],
    ]) {
      const body = await statement(privy, wallet, privyUserId, { accounts });
      expect(await read(await send(privyUserId, body))).toEqual(UNVERIFIED);
    }
    expect((await stored(database.app, privyUserId)).user.walletAddress).toBeNull();
  });

  it.each([
    ['for another Privy app', { aud: 'cmx8ail4b00aa0gkzzzstklss' }],
    ['from another issuer', { iss: 'privy.example' }],
  ])('refuses a token %s', async (_label, claims) => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = {
      ...(await statement(privy, wallet, privyUserId)),
      identityToken: await privy.identityTokenWith(
        privyUserId,
        [embeddedSolana(wallet.address)],
        claims,
      ),
    };
    expect(await read(await send(privyUserId, body))).toEqual(UNVERIFIED);
  });
});

describe('statements sent again', () => {
  it('stores nothing for a second, different statement from a user already done', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    expect((await send(privyUserId, await statement(privy, wallet, privyUserId))).status).toBe(200);
    const later = await statement(privy, wallet, privyUserId, {
      fields: { signedAt: signedAt(1) },
    });
    expect(await read(await send(privyUserId, later))).toEqual(DONE);
    const { user, statements } = await stored(database.app, privyUserId);
    expect(statements).toHaveLength(1);
    expect(await auditOf(database.app, user.id)).toHaveLength(1);
  });

  it('refuses an old statement used again once the user is required again: sign anew', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const first = await statement(privy, wallet, privyUserId);
    expect((await send(privyUserId, first)).status).toBe(200);
    const { user } = await stored(database.app, privyUserId);
    await acceptTerms(database.app, user.id, '2026-11-01');
    expect(await read(await send(privyUserId, first))).toEqual([
      422,
      { error: 'signature_invalid' },
      'no-store',
    ]);
    const after = await stored(database.app, privyUserId);
    expect([after.user.termsVersion, after.statements.length]).toEqual(['2026-11-01', 1]);
  });

  it('stores one statement when the same one arrives twice at once, and both are done', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId);
    const answers = await Promise.all([send(privyUserId, body), send(privyUserId, body)]);
    expect(await Promise.all(answers.map(read))).toEqual([DONE, DONE]);
    expect((await stored(database.app, privyUserId)).statements).toHaveLength(1);
  });
});
