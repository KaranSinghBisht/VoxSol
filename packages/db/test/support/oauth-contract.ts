import { describe, expect, it } from 'vitest';
import { MAX_WAITING_REQUESTS } from '../../src/oauth/oauth-types.ts';
import { connectionContract } from './oauth-contract-connect.ts';
import {
  CHALLENGE,
  CLIENT,
  connectedGrant,
  grantOf,
  OTHER_CLIENT,
  pair,
  randomHash,
  REDIRECT,
  REQUEST,
  type StoreUnderTest,
} from './oauth-contract-support.ts';

export type { StoreUnderTest } from './oauth-contract-support.ts';

/**
 * The OAuth store's contract as a suite every implementation must pass
 * unchanged (`@voxsol/db/oauth-contract`): `oauthStore` on Postgres
 * (test/oauth-store.test.ts) and the app's in-memory test double
 * (apps/web src/features/mcp/server/test/memory-store.test.ts). The factory
 * makes a fresh store, moves its clock (the Postgres one ages rows as the
 * owner), and makes users. Concurrency is not covered here: the
 * two-connection races on code redemption and refresh are in
 * test/integration/oauth-races.test.ts. The tests below are the spike's,
 * moved here unchanged; oauth-contract-connect.ts adds what connecting
 * changed (replacement at the first exchange, last use, audited events).
 */

function pendingRequests(make: () => Promise<StoreUnderTest>) {
  describe('pending requests', () => {
    it('belong to the user who opened them, are taken once, and expire', async () => {
      const subject = await make();
      const [owner, other] = [await subject.newUser(), await subject.newUser()];
      const hash = randomHash();
      expect(await subject.store.savePendingRequest(hash, REQUEST, owner, 600)).toBe('saved');
      expect(await subject.store.readPendingRequest(hash, owner)).toEqual(REQUEST);
      expect(await subject.store.readPendingRequest(hash, other)).toBeNull();
      expect(await subject.store.takePendingRequest(hash, other)).toBeNull();
      expect(await subject.store.takePendingRequest(hash, owner)).toEqual(REQUEST);
      expect(await subject.store.takePendingRequest(hash, owner)).toBeNull();
      expect(await subject.store.readPendingRequest(hash, owner)).toBeNull();
      const late = randomHash();
      await subject.store.savePendingRequest(late, REQUEST, owner, 600);
      await subject.advance(600);
      expect(await subject.store.readPendingRequest(late, owner)).toBeNull();
    });

    it('keep at most 5 waiting per user, so nobody can fill anyone else’s places', async () => {
      const subject = await make();
      const [busy, other] = [await subject.newUser(), await subject.newUser()];
      const hashes = Array.from({ length: MAX_WAITING_REQUESTS }, () => randomHash());
      for (const hash of hashes) {
        expect(await subject.store.savePendingRequest(hash, REQUEST, busy, 600)).toBe('saved');
      }
      const save = (userId: string) =>
        subject.store.savePendingRequest(randomHash(), REQUEST, userId, 600);
      expect(await save(busy)).toBe('too_many');
      expect(await save(other)).toBe('saved');
      await subject.store.takePendingRequest(hashes[0] ?? '', busy);
      expect(await save(busy)).toBe('saved');
      await subject.advance(600);
      expect(await save(busy)).toBe('saved');
    });
  });
}

function codes(make: () => Promise<StoreUnderTest>) {
  describe('codes', () => {
    it('redeem once; a second use revokes the grant and its tokens', async () => {
      const subject = await make();
      const { grant, tokens, code } = await connectedGrant(subject, await subject.newUser());
      expect(await subject.store.redeemCode(code)).toEqual({ status: 'reused', grantId: grant.id });
      expect(await subject.store.findAccessToken(tokens.access)).toBeNull();
      expect(await subject.store.listGrants(grant.userId)).toEqual([]);
    });

    it('expire after their lifetime without revoking anything, and are used up all the same', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const code = randomHash();
      const grant = await subject.store.createGrant(grantOf(userId), {
        hash: code,
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        lifetimeSeconds: 60,
      });
      await subject.advance(60);
      expect(await subject.store.redeemCode(code)).toEqual({ status: 'invalid' });
      expect(await subject.store.redeemCode(code)).toEqual({ status: 'reused', grantId: grant.id });
      expect(await subject.store.redeemCode(randomHash())).toEqual({
        status: 'invalid',
      });
    });

    it('are invalid once their grant is revoked, and tokens cannot be added to it', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const code = randomHash();
      const grant = await subject.store.createGrant(grantOf(userId), {
        hash: code,
        redirectUri: REDIRECT,
        codeChallenge: CHALLENGE,
        lifetimeSeconds: 60,
      });
      expect(await subject.store.revokeGrantForUser(userId, grant.id)).toBe(true);
      expect(await subject.store.redeemCode(code)).toEqual({ status: 'invalid' });
      expect(await subject.store.saveTokens(grant.id, pair().records)).toBe(false);
    });
  });
}

function refreshTokens(make: () => Promise<StoreUnderTest>) {
  describe('refresh tokens', () => {
    it('rotate once; the retired one coming back revokes the grant', async () => {
      const subject = await make();
      const { grant, tokens } = await connectedGrant(subject, await subject.newUser());
      const next = pair();
      expect(await subject.store.rotateRefreshToken(tokens.refresh, CLIENT, next.records)).toEqual({
        status: 'ok',
        grant,
      });
      expect(await subject.store.findAccessToken(next.access)).not.toBeNull();
      expect(
        await subject.store.rotateRefreshToken(tokens.refresh, CLIENT, pair().records),
      ).toEqual({ status: 'reused', grantId: grant.id });
      expect(await subject.store.findAccessToken(next.access)).toBeNull();
    });

    it("refuse another client's rotation without using the token up, and expire", async () => {
      const subject = await make();
      const { tokens } = await connectedGrant(subject, await subject.newUser());
      const stolen = await subject.store.rotateRefreshToken(
        tokens.refresh,
        OTHER_CLIENT,
        pair().records,
      );
      expect(stolen).toEqual({ status: 'invalid' });
      expect(await subject.store.rotateRefreshToken(tokens.access, CLIENT, pair().records)).toEqual(
        {
          status: 'invalid',
        },
      );
      await subject.advance(30 * 24 * 3600);
      expect(
        await subject.store.rotateRefreshToken(tokens.refresh, CLIENT, pair().records),
      ).toEqual({
        status: 'invalid',
      });
    });
  });
}

function grants(make: () => Promise<StoreUnderTest>) {
  describe('grants', () => {
    it('serve their access tokens until those expire, and end at their absolute lifetime', async () => {
      const subject = await make();
      const { tokens } = await connectedGrant(subject, await subject.newUser());
      expect(await subject.store.findAccessToken(tokens.access)).toMatchObject({
        expiresInSeconds: 600,
      });
      expect(await subject.store.findAccessToken(tokens.refresh)).toBeNull();
      await subject.advance(600);
      expect(await subject.store.findAccessToken(tokens.access)).toBeNull();
      // Refreshed every day, the grant still ends after ninety days.
      let refresh = tokens.refresh;
      for (let day = 1; day < 90; day += 1) {
        await subject.advance(24 * 3600);
        const next = pair();
        const rotated = await subject.store.rotateRefreshToken(refresh, CLIENT, next.records);
        expect(rotated.status).toBe('ok');
        refresh = next.refresh;
      }
      await subject.advance(24 * 3600);
      expect(await subject.store.rotateRefreshToken(refresh, CLIENT, pair().records)).toEqual({
        status: 'invalid',
      });
    });

    it('are listed newest first for their user only, and revoked only by their user or client', async () => {
      const subject = await make();
      const [userId, other] = [await subject.newUser(), await subject.newUser()];
      const first = await connectedGrant(subject, userId, OTHER_CLIENT);
      const second = await connectedGrant(subject, userId, CLIENT);
      await connectedGrant(subject, other, CLIENT);
      const listed = await subject.store.listGrants(userId);
      expect(listed.map((grant) => grant.id)).toEqual([second.grant.id, first.grant.id]);
      expect(await subject.store.revokeGrantForUser(other, second.grant.id)).toBe(false);
      await subject.store.revokeByToken(second.tokens.access, OTHER_CLIENT);
      expect(await subject.store.findAccessToken(second.tokens.access)).not.toBeNull();
      await subject.store.revokeByToken(second.tokens.refresh, CLIENT);
      expect(await subject.store.findAccessToken(second.tokens.access)).toBeNull();
      expect(await subject.store.revokeGrantForUser(userId, second.grant.id)).toBe(false);
    });

    it("replace the user's earlier grant to the same client, and no one else's", async () => {
      const subject = await make();
      const [userId, other] = [await subject.newUser(), await subject.newUser()];
      const old = await connectedGrant(subject, userId);
      const kept = await connectedGrant(subject, other);
      const otherClient = await connectedGrant(subject, userId, OTHER_CLIENT);
      const fresh = await connectedGrant(subject, userId);
      expect(await subject.store.findAccessToken(old.tokens.access)).toBeNull();
      expect(await subject.store.findAccessToken(kept.tokens.access)).not.toBeNull();
      expect(await subject.store.findAccessToken(otherClient.tokens.access)).not.toBeNull();
      const ids = (await subject.store.listGrants(userId)).map((grant) => grant.id);
      expect(ids).toEqual([fresh.grant.id, otherClient.grant.id]);
    });
  });
}

/** The whole contract, for one store implementation. */
export function describeStoreContract(name: string, make: () => Promise<StoreUnderTest>): void {
  describe(`OAuth store contract: ${name}`, () => {
    pendingRequests(make);
    codes(make);
    refreshTokens(make);
    grants(make);
    connectionContract(make);
  });
}
