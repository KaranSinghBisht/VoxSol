import { describe, expect, it } from 'vitest';
import {
  approvedGrant,
  CLIENT,
  connectedGrant,
  OTHER_CLIENT,
  pair,
  type StoreUnderTest,
} from './oauth-contract-support.ts';

/**
 * What connecting changed after the spike: a grant replaces the user's
 * other grants to its client only when its first token exchange completes,
 * Connected apps lists completed connections with their last use, and
 * every connect, revoke and reuse is an event in the user's own history.
 */
export function connectionContract(make: () => Promise<StoreUnderTest>): void {
  describe('connecting', () => {
    it('replaces nothing at approval; the first exchange ends every other grant to that client', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const working = await connectedGrant(subject, userId);
      const abandoned = await approvedGrant(subject, userId);
      const newer = await approvedGrant(subject, userId);
      expect(await subject.store.findAccessToken(working.tokens.access)).not.toBeNull();
      expect((await subject.store.listGrants(userId)).map((g) => g.id)).toEqual([working.grant.id]);
      expect(await subject.store.redeemCode(newer.code)).toMatchObject({ status: 'ok' });
      expect(await subject.store.saveTokens(newer.grant.id, pair().records)).toBe(true);
      expect(await subject.store.findAccessToken(working.tokens.access)).toBeNull();
      expect(await subject.store.redeemCode(abandoned.code)).toEqual({ status: 'invalid' });
      expect((await subject.store.listGrants(userId)).map((g) => g.id)).toEqual([newer.grant.id]);
    });

    it('revokes the grant of a code exchange that failed its checks', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const { grant, code } = await approvedGrant(subject, userId);
      expect(await subject.store.redeemCode(code)).toMatchObject({ status: 'ok' });
      await subject.store.revokeForMismatch(grant.id);
      expect(await subject.store.saveTokens(grant.id, pair().records)).toBe(false);
      await subject.store.revokeForMismatch(grant.id);
      const events = await subject.store.listConnectionEvents(userId, 10);
      expect(events).toMatchObject([{ kind: 'revoked', by: 'mismatch', connected: false }]);
    });

    it('lists when each connection completed and was last used', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const { tokens } = await connectedGrant(subject, userId);
      const [before] = await subject.store.listGrants(userId);
      expect(before?.lastUsedAt).toBeNull();
      expect(before?.connectedAt).toBeGreaterThanOrEqual(before?.createdAt ?? Infinity);
      await subject.store.findAccessToken(tokens.access);
      const [after] = await subject.store.listGrants(userId);
      expect(after?.lastUsedAt).toBeGreaterThanOrEqual(after?.connectedAt ?? Infinity);
    });
  });

  describe('connection events', () => {
    it('records connect, replace, reuse and revoke, newest first, for their user only', async () => {
      const subject = await make();
      const [userId, other] = [await subject.newUser(), await subject.newUser()];
      const first = await connectedGrant(subject, userId);
      const second = await connectedGrant(subject, userId);
      const code = await connectedGrant(subject, userId, OTHER_CLIENT);
      await subject.store.redeemCode(code.code);
      await subject.store.revokeGrantForUser(userId, second.grant.id);
      await subject.store.revokeByToken(second.tokens.access, CLIENT);
      const events = await subject.store.listConnectionEvents(userId, 10);
      expect(events).toMatchObject([
        { kind: 'revoked', by: 'user', connected: true, grantId: second.grant.id },
        { kind: 'reused', token: 'code', grantId: code.grant.id, clientId: OTHER_CLIENT },
        { kind: 'connected', scopes: ['read'], grantId: code.grant.id },
        { kind: 'connected', grantId: second.grant.id },
        { kind: 'revoked', by: 'replaced', connected: true, grantId: first.grant.id },
        { kind: 'connected', grantId: first.grant.id, clientId: CLIENT },
      ]);
      expect(events.map((event) => event.at)).toEqual(
        [...events.map((event) => event.at)].sort((a, b) => b - a),
      );
      expect(await subject.store.listConnectionEvents(userId, 2)).toHaveLength(2);
      expect(await subject.store.listConnectionEvents(other, 10)).toEqual([]);
    });

    it('answers a code used again and again as reused, and records it once', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const { grant, code } = await connectedGrant(subject, userId);
      for (let time = 0; time < 2; time += 1) {
        expect(await subject.store.redeemCode(code)).toEqual({
          status: 'reused',
          grantId: grant.id,
        });
      }
      const events = await subject.store.listConnectionEvents(userId, 10);
      expect(events.map((event) => event.kind)).toEqual(['reused', 'connected']);
    });

    it('records a refresh token used twice, once', async () => {
      const subject = await make();
      const userId = await subject.newUser();
      const { grant, tokens } = await connectedGrant(subject, userId);
      await subject.store.rotateRefreshToken(tokens.refresh, CLIENT, pair().records);
      await subject.store.rotateRefreshToken(tokens.refresh, CLIENT, pair().records);
      await subject.store.rotateRefreshToken(tokens.refresh, CLIENT, pair().records);
      const [latest, ...rest] = await subject.store.listConnectionEvents(userId, 10);
      expect(latest).toMatchObject({ kind: 'reused', token: 'refresh', grantId: grant.id });
      expect(rest.map((event) => event.kind)).toEqual(['connected']);
    });
  });
}
