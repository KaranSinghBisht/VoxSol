import { generateKeyPair, getAddressFromPublicKey, signBytes } from '@solana/kit';
import {
  buildSignedMessage,
  verifySignedMessage,
  type FirstUseStatement,
} from '@voxsol/solana/message';
import { describe, expect, it, vi } from 'vitest';
import {
  ok,
  SIGNED_OUT,
  tooManyRequests,
  unavailable,
  type ApiOutcome,
} from '@/features/auth/api-outcome';
import type { MessageSignature, Signed } from '@/features/signing/sign-steps';
import { signatureBytesOf } from '@/features/signing/wire-fields';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ONBOARDING_ERRORS,
  firstUseStatementOf,
  type OnboardingRequest,
} from '../contract';
import type { FirstUseEvent } from '../first-use-flow';
import { runFirstUse, saveProblemOf, type SaveAnswer } from '../run-first-use';

const USER = 'did:privy:example000000000000000000';
const NOW = new Date('2026-12-07T10:15:30.123Z');
/** Shaped like a JWT; the browser only passes it on. */
const IDENTITY_TOKEN = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl';

async function setup(saveAnswer: ApiOutcome<SaveAnswer>) {
  const keys = await generateKeyPair();
  const wallet = await getAddressFromPublicKey(keys.publicKey);
  const events: FirstUseEvent[] = [];
  const signed: FirstUseStatement[] = [];
  const sign = async (statement: FirstUseStatement): Promise<Signed<MessageSignature>> => {
    signed.push(statement);
    const built = buildSignedMessage(statement);
    if (!built.ok) throw new Error(built.problem);
    const signature = Uint8Array.from(await signBytes(keys.privateKey, built.value));
    return { ok: true, value: { bytes: built.value, signature }, timing: { mfaMs: 1, signMs: 1 } };
  };
  const save = vi.fn<(request: OnboardingRequest) => Promise<ApiOutcome<SaveAnswer>>>(() =>
    Promise.resolve(saveAnswer),
  );
  const deps = {
    sign,
    save,
    identityToken: () => Promise.resolve<string | null>(IDENTITY_TOKEN),
    now: () => NOW,
    dispatch: (event: FirstUseEvent) => events.push(event),
  };
  return { wallet, deps, events, signed, save };
}

describe('runFirstUse', () => {
  it('signs today’s statement for the session’s wallet and user, then saves what the server can verify', async () => {
    const { wallet, deps, events, signed, save } = await setup(ok('saved'));
    await runFirstUse(deps, { wallet, userId: USER });
    expect(signed).toEqual([
      {
        kind: 'first_use',
        wallet,
        userId: USER,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        signedAt: '2026-12-07T10:15:30.123Z',
      },
    ]);
    expect(events).toEqual([{ type: 'signed' }, { type: 'saved' }]);
    const request = save.mock.calls[0]?.[0];
    if (request === undefined) throw new Error('nothing was saved');
    expect(request.identityToken).toBe(IDENTITY_TOKEN);
    const rebuilt = buildSignedMessage(firstUseStatementOf(request));
    if (!rebuilt.ok) throw new Error(rebuilt.problem);
    const verified = await verifySignedMessage(rebuilt.value, signatureBytesOf(request.signature), {
      kind: 'first_use',
      wallet,
    });
    expect(verified.ok).toBe(true);
  });

  it('saves nothing when signing fails, and says why', async () => {
    const { wallet, deps, events, save } = await setup(ok('saved'));
    const refused = {
      ...deps,
      sign: () => Promise.resolve({ ok: false, failure: 'mfa_failed' } as const),
    };
    await runFirstUse(refused, { wallet, userId: USER });
    expect(events).toEqual([{ type: 'sign_failed', failure: 'mfa_failed' }]);
    expect(save).not.toHaveBeenCalled();
  });

  it('saves nothing without an identity token, and says so', async () => {
    const { wallet, deps, events, save } = await setup(ok('saved'));
    for (const identityToken of [
      () => Promise.resolve(null),
      () => Promise.reject(new Error('privy')),
    ]) {
      events.length = 0;
      await runFirstUse({ ...deps, identityToken }, { wallet, userId: USER });
      expect(events).toEqual([{ type: 'signed' }, { type: 'save_failed', problem: 'identity' }]);
    }
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    [ok<SaveAnswer>('blocked'), 'blocked'],
    [ok<SaveAnswer>('identity'), 'identity'],
    [ok<SaveAnswer>('outdated'), 'outdated'],
    [ok<SaveAnswer>('clock'), 'clock'],
    [tooManyRequests(5), 'slow_down'],
    [unavailable(), 'unavailable'],
    [SIGNED_OUT, 'unavailable'],
  ] as const)('reports a failed save as %j', async (answer, problem) => {
    const { wallet, deps, events } = await setup(answer);
    await runFirstUse(deps, { wallet, userId: USER });
    expect(events).toEqual([{ type: 'signed' }, { type: 'save_failed', problem }]);
  });
});

describe('saveProblemOf', () => {
  it('explains every fixed error code of POST /api/onboarding', () => {
    const explained = Object.fromEntries(
      Object.keys(ONBOARDING_ERRORS).map((code) => [
        code,
        saveProblemOf(code as keyof typeof ONBOARDING_ERRORS),
      ]),
    );
    expect(explained).toEqual({
      invalid_request: 'rejected',
      unauthorized: 'unavailable',
      forbidden_origin: 'rejected',
      onboarding_required: 'rejected',
      method_not_allowed: 'rejected',
      idempotency_key_reused: 'rejected',
      rate_limited: 'slow_down',
      internal_error: 'unavailable',
      unavailable: 'unavailable',
      not_configured: 'unavailable',
      wrong_user: 'rejected',
      wrong_wallet: 'rejected',
      identity_unverified: 'identity',
      outdated_version: 'outdated',
      address_blocked: 'blocked',
      stale_signature: 'clock',
      signature_invalid: 'rejected',
      region_not_served: 'region',
    });
  });
});
