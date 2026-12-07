import { describe, expect, it } from 'vitest';
import { tokenEndpoint } from '../token-endpoint';
import {
  connected,
  issued,
  oauthParts,
  refreshRequest,
  type OAuthParts,
  type TestClient,
} from './harness';
import { modernRequest } from './mcp-client';
import { CLAUDE, CLAUDE_CODE, CONFIG, formPost } from './support';

async function refreshWith(parts: OAuthParts, token: string, client: TestClient = CLAUDE) {
  return tokenEndpoint(refreshRequest(client, token), parts.tokenDeps);
}

async function status(parts: OAuthParts, accessToken: string): Promise<number> {
  return (await parts.mcp(modernRequest(accessToken, 'tools/list'))).status;
}

describe('refresh with rotation', () => {
  it('issues a new pair each time; the old refresh token never works twice', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const next = await issued(await refreshWith(parts, tokens.refresh_token));
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    expect(next.access_token).not.toBe(tokens.access_token);
    expect(next.scope).toBe('read propose');
    const third = await issued(await refreshWith(parts, next.refresh_token));
    expect(await status(parts, third.access_token)).toBe(200);
  });

  it('treats a rotated token coming back as theft: the whole grant goes, the thief and Claude alike', async () => {
    const parts = oauthParts();
    const { tokens, grant } = await connected(parts);
    // Claude refreshes; someone who copied the first refresh token tries it afterwards.
    const claudes = await issued(await refreshWith(parts, tokens.refresh_token));
    const thief = await refreshWith(parts, tokens.refresh_token);
    expect([thief.status, await thief.json()]).toEqual([400, { error: 'invalid_grant' }]);
    expect(await status(parts, claudes.access_token)).toBe(401);
    expect((await refreshWith(parts, claudes.refresh_token)).status).toBe(400);
    expect(await parts.store.listGrants(grant.userId)).toEqual([]);
    expect(parts.tokenLog.mock.calls).toEqual([['mcp.refresh_reused', { grantId: grant.id }]]);
  });

  it('works the same when the thief is first: Claude is refused next and the grant is gone', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const thiefs = await issued(await refreshWith(parts, tokens.refresh_token));
    expect((await refreshWith(parts, tokens.refresh_token)).status).toBe(400);
    expect(await status(parts, thiefs.access_token)).toBe(401);
  });

  it("refuses another client's refresh, without using the token up", async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    expect((await refreshWith(parts, tokens.refresh_token, CLAUDE_CODE)).status).toBe(400);
    expect((await refreshWith(parts, tokens.refresh_token)).status).toBe(200);
  });

  it('refuses another resource with invalid_target, without using the token up', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const request = formPost(CONFIG.endpoints.token, {
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: CLAUDE.clientId,
      resource: 'https://voxsol.app/api/me',
    });
    const response = await tokenEndpoint(request, parts.tokenDeps);
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid_target' }]);
    expect((await refreshWith(parts, tokens.refresh_token)).status).toBe(200);
  });

  it('lets an access token lapse after ten minutes, and the refresh token carry on', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    parts.clock.advance(CONFIG.lifetimes.accessTokenSeconds);
    expect(await status(parts, tokens.access_token)).toBe(401);
    const next = await issued(await refreshWith(parts, tokens.refresh_token));
    expect(await status(parts, next.access_token)).toBe(200);
  });

  it('refuses a refresh token past its thirty days', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    parts.clock.advance(CONFIG.lifetimes.refreshTokenSeconds);
    const response = await refreshWith(parts, tokens.refresh_token);
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid_grant' }]);
  });

  it('refuses an access token presented as a refresh token', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    expect((await refreshWith(parts, tokens.access_token)).status).toBe(400);
  });
});
