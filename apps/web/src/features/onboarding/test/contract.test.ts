import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateKeyPair, getAddressFromPublicKey, signBytes } from '@solana/kit';
import { buildSignedMessage, verifySignedMessage } from '@voxsol/solana/message';
import { describe, expect, it } from 'vitest';
import { base58Of, signatureBytesOf } from '@/features/signing/wire-fields';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { LEGAL_DIRECTORY } from '@/features/legal/document';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  MeResponse,
  ONBOARDING_ERRORS,
  OnboardingErrorBody,
  OnboardingRequest,
  firstUseStatementOf,
} from '../contract';

const USER = 'did:privy:example000000000000000000';

async function signedRequest() {
  const keys = await generateKeyPair();
  const wallet = await getAddressFromPublicKey(keys.publicKey);
  const statement = {
    kind: 'first_use',
    wallet,
    userId: USER,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    signedAt: '2026-12-07T10:15:30.000Z',
  } as const;
  const built = buildSignedMessage(statement);
  if (!built.ok) throw new Error(built.problem);
  const signature = await signBytes(keys.privateKey, built.value);
  const { userId, termsVersion, privacyVersion, signedAt } = statement;
  const fields = { wallet, userId, termsVersion, privacyVersion, signedAt };
  const identityToken = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl';
  return { wallet, body: { ...fields, signature: base58Of(signature), identityToken } };
}

describe('GET /api/me', () => {
  it('reads an answer without the onboarding field, as today’s server sends', () => {
    expect(MeResponse.parse({ userId: USER })).toEqual({ userId: USER });
  });

  it.each(['required', 'done'] as const)('reads onboarding: %s', (onboarding) => {
    expect(MeResponse.parse({ userId: USER, onboarding })).toEqual({ userId: USER, onboarding });
  });

  it('refuses an onboarding state it does not know, and a user ID that is no Privy DID', () => {
    expect(MeResponse.safeParse({ userId: USER, onboarding: 'maybe' }).success).toBe(false);
    expect(MeResponse.safeParse({ userId: 'someone' }).success).toBe(false);
  });
});

describe('POST /api/onboarding', () => {
  it('lets the server rebuild exactly the bytes the wallet signed, and verify them', async () => {
    const { wallet, body } = await signedRequest();
    const request = OnboardingRequest.parse(JSON.parse(JSON.stringify(body)));
    const rebuilt = buildSignedMessage(firstUseStatementOf(request));
    if (!rebuilt.ok) throw new Error(rebuilt.problem);
    const verified = await verifySignedMessage(rebuilt.value, signatureBytesOf(request.signature), {
      kind: 'first_use',
      wallet,
    });
    expect(verified.ok).toBe(true);
  });

  it.each([
    ['an extra field', { extra: 1 }],
    ['a wallet that is no address', { wallet: 'not-an-address' }],
    ['a signature that is not 64 bytes', { signature: '3mJr7AoUXx2Wqd' }],
    ['a time with an offset', { signedAt: '2026-12-07T15:45:30.000+05:30' }],
    ['a version with a line break', { termsVersion: '2026-12-02\nWallet: x' }],
    ['another user ID shape', { userId: 'did:privy:abc def' }],
    ['no identity token', { identityToken: undefined }],
    ['an identity token that is no JWT', { identityToken: 'not a token' }],
  ])('refuses %s', async (_case, change) => {
    const { body } = await signedRequest();
    expect(OnboardingRequest.safeParse({ ...body, ...change }).success).toBe(false);
  });

  it('names a status for every fixed error code, and reads only those codes', () => {
    for (const [code, status] of Object.entries(ONBOARDING_ERRORS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(OnboardingErrorBody.parse({ error: code })).toEqual({ error: code });
    }
    expect(OnboardingErrorBody.safeParse({ error: 'Database exploded' }).success).toBe(false);
  });

  it("includes every code the route kit answers itself, with the kit's status", () => {
    expect(ONBOARDING_ERRORS).toMatchObject(KIT_ERRORS);
    expect([ONBOARDING_ERRORS.identity_unverified, ONBOARDING_ERRORS.address_blocked]).toEqual([
      403, 422,
    ]);
  });

  /**
   * The privacy notice changed on 14 and 15 December while people went on
   * signing the version of the 12th. Now a new date without a new version fails.
   */
  it.each([
    ['terms', CURRENT_TERMS_VERSION],
    ['privacy', CURRENT_PRIVACY_VERSION],
  ])('asks people to sign the %s as last updated', async (name, version) => {
    const text = await readFile(join(LEGAL_DIRECTORY, `${name}.en.md`), 'utf8');
    const day = /^Last updated: (\d{1,2}) December 2026$/m.exec(text)?.[1];
    expect(version).toBe(`2026-12-${day?.padStart(2, '0') ?? 'no date'}`);
  });
});
