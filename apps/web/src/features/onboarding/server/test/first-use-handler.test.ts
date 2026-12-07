import { getUser, upsertUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SIGNED_AT_MAX_AGE_MS, SIGNED_AT_MAX_AHEAD_MS } from '@/server/signed-message';
import {
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  NOW,
  screeningListing,
  screeningWithoutList,
  signedAt,
} from '@/server/test/support/screening';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import {
  onboardedUser,
  signedBy,
  throwawayWallet,
  type TestWallet,
} from '@/server/test/support/test-wallet';
import type { RouteDeps } from '@/server/user-route';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ONBOARDING_ERRORS,
  type OnboardingRequest,
} from '../../contract';
import { FIRST_USE_ERRORS, firstUseRoute } from '../first-use-handler';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

type Fields = Omit<OnboardingRequest, 'signature'>;

/** The statement for today's documents, signed now by `signer` (or by `signAs`, to forge). */
async function statement(
  signer: TestWallet,
  userId: string,
  overrides: Partial<Fields> = {},
  signAs: TestWallet = signer,
): Promise<OnboardingRequest> {
  const fields: Fields = {
    wallet: signer.address,
    userId,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    signedAt: signedAt(),
    ...overrides,
  };
  return { ...fields, signature: await signedBy(signAs, { kind: 'first_use', ...fields }) };
}

function setup(screen = screeningListing([]), overrides: Partial<RouteDeps> = {}) {
  const route = firstUseRoute({ screen });
  const setupDeps = routeDeps(privy, database.app, { now: () => NOW, ...overrides });
  const send = async (privyUserId: string, body: unknown) => {
    const token = await privy.tokenFor(privyUserId);
    return route(post('/api/onboarding', body, { token }), setupDeps.deps);
  };
  return { ...setupDeps, send, screen };
}

async function storedUser(privyUserId: string) {
  const { id } = await upsertUser(database.app, privyUserId);
  return getUser(database.app, id);
}

describe('POST /api/onboarding: a valid statement', () => {
  it('binds the wallet, stores the three facts, audits, and answers done', async () => {
    const { send, audit } = setup();
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(wallet, privyUserId);
    const response = await send(privyUserId, body);
    expect(await read(response)).toEqual([200, { onboarding: 'done' }, 'no-store']);
    const user = await storedUser(privyUserId);
    expect(user?.walletAddress).toBe(wallet.address);
    expect(user?.adultConfirmedAt).toBeInstanceOf(Date);
    expect([user?.termsVersion, user?.privacyVersion]).toEqual(['2026-12-02', '2026-12-02']);
    expect(audit).toHaveBeenCalledExactlyOnceWith(user?.id, {
      event: 'first_use',
      fields: {
        decision: 'stored',
        termsVersion: '2026-12-02',
        privacyVersion: '2026-12-02',
        signedAt: body.signedAt,
        screening: 'clear',
        listPublishedOn: '2026-12-05',
      },
    });
  });

  it('is idempotent: the same statement again is done, and stores nothing new', async () => {
    const { send, audit } = setup();
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(wallet, privyUserId);
    expect((await send(privyUserId, body)).status).toBe(200);
    const first = await storedUser(privyUserId);
    const again = await send(privyUserId, body);
    expect(await read(again)).toEqual([200, { onboarding: 'done' }, 'no-store']);
    const second = await storedUser(privyUserId);
    expect(second?.termsAcceptedAt).toEqual(first?.termsAcceptedAt);
    expect(second?.walletVerifiedAt).toEqual(first?.walletVerifiedAt);
    expect(audit.mock.calls.map(([, fact]) => fact.fields.decision)).toEqual(['stored', 'repeat']);
  });

  it("lets a 'cannot say' screening through, and the audit fact records it", async () => {
    const { send, audit } = setup(screeningWithoutList());
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    expect((await send(privyUserId, await statement(wallet, privyUserId))).status).toBe(200);
    expect(audit.mock.calls[0]?.[1].fields).toMatchObject({
      decision: 'stored',
      screening: 'cannot_say',
      screeningReason: 'list_unavailable',
    });
  });
});

describe('POST /api/onboarding: refusals', () => {
  it('refuses a statement for another user ID: wrong_user, nothing stored', async () => {
    const { send } = setup();
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(wallet, newPrivyUserId());
    expect(await read(await send(privyUserId, body))).toEqual([
      403,
      { error: 'wrong_user' },
      'no-store',
    ]);
    expect((await storedUser(privyUserId))?.walletAddress).toBeNull();
  });

  it.each([
    ['Terms', { termsVersion: '2026-11-01' }],
    ['privacy notice', { privacyVersion: '2026-11-01' }],
  ])('refuses an older %s version: outdated_version', async (_label, overrides) => {
    const { send } = setup();
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(wallet, privyUserId, overrides);
    expect(await read(await send(privyUserId, body))).toEqual([
      409,
      { error: 'outdated_version' },
      'no-store',
    ]);
  });

  it.each([
    ['older than 5 minutes', -SIGNED_AT_MAX_AGE_MS - 1],
    ['more than 2 minutes ahead', SIGNED_AT_MAX_AHEAD_MS + 1],
  ])('refuses a signature %s: stale_signature', async (_label, offset) => {
    const { send } = setup();
    const [privyUserId, wallet] = [newPrivyUserId(), await throwawayWallet()];
    const body = await statement(wallet, privyUserId, { signedAt: signedAt(offset) });
    expect(await read(await send(privyUserId, body))).toEqual([
      422,
      { error: 'stale_signature' },
      'no-store',
    ]);
    expect((await storedUser(privyUserId))?.walletAddress).toBeNull();
  });

  it('refuses a signature by another key, or over other fields: signature_invalid', async () => {
    const { send } = setup();
    const [privyUserId, wallet, forger] = [
      newPrivyUserId(),
      await throwawayWallet(),
      await throwawayWallet(),
    ];
    const forged = await statement(wallet, privyUserId, {}, forger);
    const altered = { ...(await statement(wallet, privyUserId)), signedAt: signedAt(1) };
    for (const body of [forged, altered]) {
      expect(await read(await send(privyUserId, body))).toEqual([
        422,
        { error: 'signature_invalid' },
        'no-store',
      ]);
    }
    expect((await storedUser(privyUserId))?.walletAddress).toBeNull();
  });

  it('refuses another wallet for an onboarded user: wrong_wallet, the first one stays', async () => {
    const { send } = setup();
    const [privyUserId, first, second] = [
      newPrivyUserId(),
      await throwawayWallet(),
      await throwawayWallet(),
    ];
    expect((await send(privyUserId, await statement(first, privyUserId))).status).toBe(200);
    const body = await statement(second, privyUserId);
    expect(await read(await send(privyUserId, body))).toEqual([
      403,
      { error: 'wrong_wallet' },
      'no-store',
    ]);
    expect((await storedUser(privyUserId))?.walletAddress).toBe(first.address);
  });

  it('refuses a wallet another user holds, in the same words, without saying whose', async () => {
    const { send } = setup();
    const wallet = await throwawayWallet();
    await onboardedUser(database.app, newPrivyUserId(), wallet.address);
    const privyUserId = newPrivyUserId();
    const response = await send(privyUserId, await statement(wallet, privyUserId));
    expect([response.status, await response.text()]).toEqual([403, '{"error":"wrong_wallet"}']);
    expect((await storedUser(privyUserId))?.walletAddress).toBeNull();
  });

  it('refuses a wallet the sanctions list names: address_blocked, audited, nothing stored', async () => {
    const wallet = await throwawayWallet();
    const { send, audit } = setup(screeningListing([wallet.address]));
    const privyUserId = newPrivyUserId();
    expect(await read(await send(privyUserId, await statement(wallet, privyUserId)))).toEqual([
      422,
      { error: 'address_blocked' },
      'no-store',
    ]);
    const user = await storedUser(privyUserId);
    expect([user?.walletAddress, user?.adultConfirmedAt, user?.termsVersion]).toEqual([
      null,
      null,
      null,
    ]);
    expect(audit.mock.calls[0]?.[1].fields).toMatchObject({
      decision: 'refused',
      screening: 'listed',
    });
  });

  it('answers the contract codes the kit produces', async () => {
    const wallet = await throwawayWallet();
    const privyUserId = newPrivyUserId();
    const body = await statement(wallet, privyUserId);
    const route = firstUseRoute({ screen: screeningListing([]) });
    const { deps } = routeDeps(privy, database.app, { now: () => NOW });
    const noToken = await route(post('/api/onboarding', body), deps);
    expect(await read(noToken)).toEqual([401, { error: 'unauthorized' }, 'no-store']);
    const token = await privy.tokenFor(privyUserId);
    const missing = await route(
      post('/api/onboarding', { ...body, wallet: undefined }, { token }),
      deps,
    );
    expect(await read(missing)).toEqual([400, { error: 'invalid_request' }, 'no-store']);
    const deny = vi.fn(() => ({ ok: false as const, retryAfterSeconds: 6 }));
    const limited = await route(post('/api/onboarding', body, { token }), {
      ...deps,
      budgets: { read: deny, write: deny },
    });
    expect(await read(limited)).toEqual([429, { error: 'rate_limited' }, 'no-store']);
    const dead = database.connectApp();
    await dead.end();
    const down = await route(post('/api/onboarding', body, { token }), {
      ...deps,
      database: () => ({ ok: true, db: dead }),
    });
    expect(await read(down)).toEqual([503, { error: 'unavailable' }, 'no-store']);
  });

  it('answers each code with the status the contract gives it', () => {
    for (const [code, status] of Object.entries(ONBOARDING_ERRORS)) {
      expect(FIRST_USE_ERRORS[code as keyof typeof ONBOARDING_ERRORS]).toBe(status);
    }
    expect(FIRST_USE_ERRORS.address_blocked).toBe(422);
  });
});
