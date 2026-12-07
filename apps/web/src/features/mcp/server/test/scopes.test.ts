import { describe, expect, it } from 'vitest';
import { matchesRegisteredRedirect } from '../redirect-uri';
import { approvedScopes, grantableScopes, mayPropose, requestedScopes } from '../scopes';
import { hasSecretShape, newSecret, secretHash, verifierMatches } from '../secrets';
import { pkce } from './support';

describe('scopes', () => {
  it('reads a request generously but never beyond read and propose, and always with read', () => {
    expect(requestedScopes(undefined)).toEqual(['read']);
    expect(requestedScopes('')).toEqual(['read']);
    expect(requestedScopes('propose')).toEqual(['read', 'propose']);
    expect(requestedScopes('offline_access read propose admin *')).toEqual(['read', 'propose']);
    expect(requestedScopes('read  propose')).toEqual(['read', 'propose']);
  });

  it.each([
    ['https://claude.ai/api/mcp/auth_callback', true],
    ['https://claude.com/api/mcp/auth_callback', false],
    ['http://localhost:3118/callback', true],
    ['http://127.0.0.1:50211/callback', true],
    ['http://[::1]:50211/callback', true],
    ['http://claude.ai/api/mcp/auth_callback', false],
    ['https://claude.ai.evil.example/cb', false],
    ['https://evil.example/claude.ai', false],
    ['https://sub.claude.ai/cb', false],
    ['https://localhost/callback', false],
    ['http://localhost.evil.example/callback', false],
    ['not a url', false],
  ])('propose for a redirect to %s: %s', (uri, allowed) => {
    expect(mayPropose(uri)).toBe(allowed);
    expect(grantableScopes(['read', 'propose'], uri)).toEqual(
      allowed ? ['read', 'propose'] : ['read'],
    );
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
});
