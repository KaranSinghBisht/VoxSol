import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SIGNED_AT_MAX_AGE_MS, SIGNED_AT_MAX_AHEAD_MS } from '@/server/signed-message';
import {
  auditOf,
  newPrivyUserId,
  post,
  read,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { screeningListing, screeningWithoutList, signedAt } from '@/server/test/support/screening';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { onboardedUser, throwawayWallet } from '@/server/test/support/test-wallet';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION, ONBOARDING_ERRORS } from '../../contract';
import { firstUseSetup, statement, stored } from './first-use-helpers';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const refused = (error: keyof typeof ONBOARDING_ERRORS) => [
  ONBOARDING_ERRORS[error],
  { error },
  'no-store',
];

describe('POST /api/onboarding: a valid statement', () => {
  it('binds the wallet, stores the facts and the signed statement, and audits them', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId);
    expect(await read(await send(privyUserId, body))).toEqual([
      200,
      { onboarding: 'done' },
      'no-store',
    ]);
    const { user, statements } = await stored(database.app, privyUserId);
    expect(user.walletAddress).toBe(wallet.address);
    expect(user.adultConfirmedAt).toBeInstanceOf(Date);
    expect([user.termsVersion, user.privacyVersion]).toEqual([
      CURRENT_TERMS_VERSION,
      CURRENT_PRIVACY_VERSION,
    ]);
    expect(statements).toEqual([{ wallet_address: wallet.address, signature: body.signature }]);
    expect(await auditOf(database.app, user.id)).toEqual([
      {
        kind: 'first_use',
        data: {
          decision: 'stored',
          wallet: wallet.address,
          termsVersion: CURRENT_TERMS_VERSION,
          privacyVersion: CURRENT_PRIVACY_VERSION,
          signedAt: body.signedAt,
          signature: body.signature,
          screening: 'clear',
          screeningNote: '2026-12-05',
        },
      },
    ]);
  });

  it('is idempotent: the same statement again is done, and stores nothing new', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId);
    expect((await send(privyUserId, body)).status).toBe(200);
    expect(await read(await send(privyUserId, body))).toEqual([
      200,
      { onboarding: 'done' },
      'no-store',
    ]);
    const { user, statements } = await stored(database.app, privyUserId);
    expect(statements).toHaveLength(1);
    expect(await auditOf(database.app, user.id)).toHaveLength(1);
  });

  it("lets a 'cannot say' screening through, and the audit entry records it", async () => {
    const { send } = firstUseSetup(privy, database.app, { screen: screeningWithoutList() });
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    expect((await send(privyUserId, await statement(privy, wallet, privyUserId))).status).toBe(200);
    const { user } = await stored(database.app, privyUserId);
    expect((await auditOf(database.app, user.id))[0]?.data).toMatchObject({
      screening: 'cannot_say',
      screeningNote: 'list_unavailable',
    });
  });
});

describe('POST /api/onboarding: the identity token', () => {
  it("refuses a fresh key signed by someone holding the victim's tokens: nothing is bound", async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [victim, real, attacker] = [
      newPrivyUserId(),
      await throwawayWallet(),
      await throwawayWallet(),
    ];
    // The victim's own identity token lists their real wallet, not the attacker's key.
    const forged = await statement(privy, attacker, victim, {
      accounts: [
        {
          type: 'wallet',
          wallet_client_type: 'privy',
          chain_type: 'solana',
          address: real.address,
        },
      ],
    });
    const response = await send(victim, forged);
    expect(await read(response)).toEqual(refused('identity_unverified'));
    const { user, statements } = await stored(database.app, victim);
    expect([user.walletAddress, user.adultConfirmedAt, statements.length]).toEqual([null, null, 0]);
  });

  it.each([
    ['for another user', { identityOf: 'did:privy:someoneelse0000' }],
    ['listing the wallet as an external wallet', { external: true }],
    ['listing an Ethereum wallet at that address', { chain: 'ethereum' }],
    ['listing no wallet', { none: true }],
  ])('refuses an identity token %s: identity_unverified', async (_label, variant) => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const account = {
      type: 'wallet',
      wallet_client_type: 'external' in variant ? 'phantom' : 'privy',
      chain_type: 'chain' in variant ? variant.chain : 'solana',
      address: wallet.address,
    };
    const body = await statement(privy, wallet, privyUserId, {
      accounts: 'none' in variant ? [] : [account],
      ...('identityOf' in variant ? { identityOf: variant.identityOf } : {}),
    });
    expect(await read(await send(privyUserId, body))).toEqual(refused('identity_unverified'));
  });

  it('refuses an identity token from another key, or an expired one', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const otherPrivy = await testPrivy();
    const foreign = {
      ...(await statement(privy, wallet, privyUserId)),
      identityToken: await otherPrivy.identityTokenFor(privyUserId, []),
    };
    expect(await read(await send(privyUserId, foreign))).toEqual(refused('identity_unverified'));
    const expired = {
      ...(await statement(privy, wallet, privyUserId)),
      identityToken: await privy.identityTokenFor(privyUserId, [], -60),
    };
    expect(await read(await send(privyUserId, expired))).toEqual(refused('identity_unverified'));
  });

  it('answers 503 unavailable, and logs, when Privy keys can not be fetched', async () => {
    const unavailable = () =>
      Promise.resolve({ ok: false as const, reason: 'unavailable' as const, detail: 'TypeError' });
    const { send, log } = firstUseSetup(privy, database.app, {}, { verifyIdentity: unavailable });
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const response = await send(privyUserId, await statement(privy, wallet, privyUserId));
    expect(await read(response)).toEqual(refused('unavailable'));
    expect(log).toHaveBeenCalledWith('onboarding.identity_unavailable', { detail: 'TypeError' });
  });
});

describe('POST /api/onboarding: refusals about the statement', () => {
  it('refuses a statement for another user ID: wrong_user, nothing stored', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId, {
      fields: { userId: newPrivyUserId() },
    });
    expect(await read(await send(privyUserId, body))).toEqual(refused('wrong_user'));
    expect((await stored(database.app, privyUserId)).user.walletAddress).toBeNull();
  });

  it.each([
    ['Terms', { termsVersion: '2026-11-01' }],
    ['privacy notice', { privacyVersion: '2026-11-01' }],
  ])('refuses an older %s version: outdated_version', async (_label, fields) => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId, { fields });
    expect(await read(await send(privyUserId, body))).toEqual(refused('outdated_version'));
  });

  it.each([
    ['older than 5 minutes', -SIGNED_AT_MAX_AGE_MS - 1],
    ['more than 2 minutes ahead', SIGNED_AT_MAX_AHEAD_MS + 1],
  ])('refuses a signature %s: stale_signature', async (_label, offset) => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId, {
      fields: { signedAt: signedAt(offset) },
    });
    expect(await read(await send(privyUserId, body))).toEqual(refused('stale_signature'));
  });

  it('refuses a signature by another key, or over other fields: signature_invalid', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, wallet, forger] = [
      newPrivyUserId(),
      await throwawayWallet(),
      await throwawayWallet(),
    ];
    const forged = await statement(privy, wallet, privyUserId, { signAs: forger });
    const altered = { ...(await statement(privy, wallet, privyUserId)), signedAt: signedAt(1) };
    for (const body of [forged, altered]) {
      expect(await read(await send(privyUserId, body))).toEqual(refused('signature_invalid'));
    }
    expect((await stored(database.app, privyUserId)).statements).toHaveLength(0);
  });

  it('refuses another wallet for an onboarded user: wrong_wallet, the first one stays', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const [privyUserId, first, second] = [
      newPrivyUserId(),
      await throwawayWallet(),
      await throwawayWallet(),
    ];
    expect((await send(privyUserId, await statement(privy, first, privyUserId))).status).toBe(200);
    const body = await statement(privy, second, privyUserId);
    expect(await read(await send(privyUserId, body))).toEqual(refused('wrong_wallet'));
    expect((await stored(database.app, privyUserId)).user.walletAddress).toBe(first.address);
  });

  it('refuses a wallet another user holds, in the same words, without saying whose', async () => {
    const { send } = firstUseSetup(privy, database.app);
    const wallet = await throwawayWallet();
    await onboardedUser(database.app, newPrivyUserId(), wallet.address);
    const privyUserId = newPrivyUserId();
    const response = await send(privyUserId, await statement(privy, wallet, privyUserId));
    expect([response.status, await response.text()]).toEqual([403, '{"error":"wrong_wallet"}']);
    expect((await stored(database.app, privyUserId)).user.walletAddress).toBeNull();
  });

  it('refuses a wallet the sanctions list names: address_blocked, audited, nothing stored', async () => {
    const wallet = await throwawayWallet();
    const { send } = firstUseSetup(privy, database.app, {
      screen: screeningListing([wallet.address]),
    });
    const privyUserId = newPrivyUserId();
    const body = await statement(privy, wallet, privyUserId);
    expect(await read(await send(privyUserId, body))).toEqual(refused('address_blocked'));
    const { user, statements } = await stored(database.app, privyUserId);
    expect([user.walletAddress, user.adultConfirmedAt, statements.length]).toEqual([null, null, 0]);
    expect((await auditOf(database.app, user.id))[0]?.data).toMatchObject({
      decision: 'refused',
      screening: 'listed',
    });
  });
});

describe('POST /api/onboarding: the kit around it', () => {
  it('answers unauthorized, invalid_request (no identity token), rate_limited and unavailable', async () => {
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(privy, wallet, privyUserId);
    const { firstUse, deps } = firstUseSetup(privy, database.app);
    const token = await privy.tokenFor(privyUserId);
    const path = '/api/onboarding';
    expect(await read(await firstUse(post(path, body), deps))).toEqual(refused('unauthorized'));
    const noIdentity = { ...body, identityToken: undefined };
    expect(await read(await firstUse(post(path, noIdentity, { token }), deps))).toEqual(
      refused('invalid_request'),
    );
    const deny = () => ({ ok: false as const, retryAfterSeconds: 6 });
    const budgets = { read: deny, write: deny };
    expect(await read(await firstUse(post(path, body, { token }), { ...deps, budgets }))).toEqual(
      refused('rate_limited'),
    );
    const dead = database.connectApp();
    await dead.end();
    const down = { ...deps, database: () => ({ ok: true as const, db: dead }) };
    expect(await read(await firstUse(post(path, body, { token }), down))).toEqual(
      refused('unavailable'),
    );
  });

  it('refuses a region Privy does not serve only after the token', async () => {
    const { firstUse, deps } = firstUseSetup(privy, database.app);
    const anonymous = post(
      '/api/onboarding',
      {},
      {
        headers: { 'x-vercel-ip-country': 'CU' },
      },
    );
    expect(await read(await firstUse(anonymous, deps))).toEqual(refused('unauthorized'));
    const token = await privy.tokenFor(newPrivyUserId());
    const cuba = post(
      '/api/onboarding',
      {},
      {
        token,
        headers: { 'x-vercel-ip-country': 'CU' },
      },
    );
    expect(await read(await firstUse(cuba, deps))).toEqual(refused('region_not_served'));
    const crimea = post(
      '/api/onboarding',
      {},
      {
        token,
        headers: { 'x-vercel-ip-country': 'UA', 'x-vercel-ip-country-region': '43' },
      },
    );
    expect(await read(await firstUse(crimea, deps))).toEqual(refused('region_not_served'));
  });
});
