import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BETA_CLIENTS, registeredClient } from '../clients';
import { isAcceptableRedirectUri, matchesRegisteredRedirect } from '../redirect-uri';
import { approvedScopes, grantableScopes, requestedScopes } from '../scopes';
import { hasSecretShape, newSecret, secretHash, verifierMatches } from '../secrets';
import { CLAUDE, CLAUDE_CODE, pkce } from './support';

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

describe('scopes', () => {
  it('reads a request generously but never beyond read and propose, and always with read', () => {
    expect(requestedScopes(undefined)).toEqual(['read']);
    expect(requestedScopes('')).toEqual(['read']);
    expect(requestedScopes('propose')).toEqual(['read', 'propose']);
    expect(requestedScopes('offline_access read propose admin *')).toEqual(['read', 'propose']);
    expect(requestedScopes('read  propose')).toEqual(['read', 'propose']);
  });

  it('offers propose only up to the client ceiling: hosted Claude may, Claude Code may not', () => {
    const claude = registeredClient(CLAUDE.clientId, BETA_CLIENTS);
    const claudeCode = registeredClient(CLAUDE_CODE.clientId, BETA_CLIENTS);
    expect(claude?.maxScope).toBe('propose');
    expect(claudeCode?.maxScope).toBe('read');
    expect(grantableScopes(['read', 'propose'], 'propose')).toEqual(['read', 'propose']);
    expect(grantableScopes(['read', 'propose'], 'read')).toEqual(['read']);
    expect(grantableScopes(['read'], 'propose')).toEqual(['read']);
  });

  it('knows a client only by its exact client ID', () => {
    for (const id of [
      'https://claude.ai/some/user/controlled/file.json',
      'https://claude.ai/oauth/mcp-oauth-client-metadata/',
      'https://claude.ai:443/oauth/mcp-oauth-client-metadata',
      'https://CLAUDE.ai/oauth/mcp-oauth-client-metadata',
      'https://claude.ai/oauth/mcp-oauth-client-metadata?x=1',
      'https://claude.ai/oauth/mcp-oauth-client-metadata#x',
      'http://claude.ai/oauth/mcp-oauth-client-metadata',
    ]) {
      expect(registeredClient(id, BETA_CLIENTS)).toBeNull();
    }
  });

  it('lets the user approve only what was offered, and never without read', () => {
    expect(approvedScopes(['read', 'propose'], ['propose', 'read'])).toEqual(['read', 'propose']);
    expect(approvedScopes(['read'], ['read', 'propose'])).toBeNull();
    expect(approvedScopes(['read', 'propose'], ['propose'])).toBeNull();
    expect(approvedScopes(['read'], [])).toBeNull();
  });
});

describe('redirect URIs: exact, except a loopback port', () => {
  const claude = ['https://claude.ai/api/mcp/auth_callback'];
  const claudeCode = ['http://localhost/callback', 'http://127.0.0.1/callback'];

  it.each([
    ['https://claude.ai/api/mcp/auth_callback', claude, true],
    ['https://claude.ai/api/mcp/auth_callback/', claude, false],
    ['https://claude.ai/api/mcp/auth_callback?next=x', claude, false],
    ['https://claude.ai:443/api/mcp/auth_callback', claude, false],
    ['https://CLAUDE.ai/api/mcp/auth_callback', claude, false],
    ['https://claude.ai/api/mcp/AUTH_CALLBACK', claude, false],
    ['https://claude.ai:8443/api/mcp/auth_callback', claude, false],
    // Even registered that way, a URI the parser would rewrite is never used.
    ['https://CLAUDE.ai/cb', ['https://CLAUDE.ai/cb'], false],
    ['http://localhost:3118/callback', claudeCode, true],
    ['http://localhost/callback', claudeCode, true],
    ['http://127.0.0.1:65000/callback', claudeCode, true],
    ['http://localhost:3118/other', claudeCode, false],
    ['http://localhost:3118/callback?x=1', claudeCode, false],
    ['http://[::1]:3118/callback', claudeCode, false],
    ['https://localhost:3118/callback', claudeCode, false],
    ['http://localhost:3118/callback', claude, false],
  ])('%s against %j: %s', (requested, registered, matches) => {
    expect(matchesRegisteredRedirect(requested, registered)).toBe(matches);
  });

  it('refuses any redirect URI over 512 characters, even one registered', () => {
    const at512 = `https://claude.ai/${'a'.repeat(512 - 'https://claude.ai/'.length)}`;
    const over = `${at512}a`;
    expect(isAcceptableRedirectUri(at512)).toBe(true);
    expect(isAcceptableRedirectUri(over)).toBe(false);
    expect(matchesRegisteredRedirect(over, [over])).toBe(false);
  });

  it('refuses credentials and fragments, even registered, and every registered URI is acceptable', () => {
    for (const uri of [
      'https://user:pw@claude.ai/api/mcp/auth_callback',
      'https://claude.ai/api/mcp/auth_callback#x',
      'http://user@localhost:3118/callback',
    ]) {
      expect(isAcceptableRedirectUri(uri)).toBe(false);
      expect(matchesRegisteredRedirect(uri, [uri])).toBe(false);
    }
    for (const client of BETA_CLIENTS) {
      expect(client.redirectUris.every(isAcceptableRedirectUri)).toBe(true);
    }
  });
});

describe('secrets and PKCE', () => {
  it('are 256 random bits behind a prefix that names their kind, and only their hash is kept', () => {
    const access = newSecret('access');
    expect(access).toMatch(/^vxs_at_[A-Za-z0-9_-]{43}$/);
    expect(newSecret('access')).not.toBe(access);
    expect(hasSecretShape(access, 'access')).toBe(true);
    expect(hasSecretShape(access, 'refresh')).toBe(false);
    expect(hasSecretShape(`${access}x`, 'access')).toBe(false);
    expect(secretHash(access)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('accepts only the S256 verifier of the challenge, never the challenge itself (plain)', () => {
    const { verifier, challenge } = pkce();
    expect(verifierMatches(verifier, challenge)).toBe(true);
    expect(verifierMatches(pkce().verifier, challenge)).toBe(false);
    expect(verifierMatches(challenge, challenge)).toBe(false);
    expect(verifierMatches('short', challenge)).toBe(false);
    expect(verifierMatches(`${verifier}!`, challenge)).toBe(false);
  });

  it('refuses a verifier outside RFC 7636 even when its hash is the challenge', () => {
    for (const verifier of [
      'a'.repeat(42),
      'a'.repeat(129),
      `${'a'.repeat(42)}!`,
      'é'.repeat(43),
    ]) {
      expect(verifierMatches(verifier, s256(verifier))).toBe(false);
    }
    expect(verifierMatches('a'.repeat(43), s256('a'.repeat(43)))).toBe(true);
    expect(verifierMatches('a'.repeat(128), s256('a'.repeat(128)))).toBe(true);
  });
});
