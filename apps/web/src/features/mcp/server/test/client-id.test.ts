import { describe, expect, it } from 'vitest';
import { BETA_CLIENT_HOSTS, clientIdProblem } from '../client-id';
import { isPublicAddress } from '../public-address';
import { ISSUER } from './support';

const check = (value: string) => clientIdProblem(value, ISSUER, 'any');

describe('client ID URLs, before anything is fetched', () => {
  it("accepts Claude's and Claude Code's, and in the beta nothing from another host", () => {
    for (const id of [
      'https://claude.ai/oauth/mcp-oauth-client-metadata',
      'https://claude.ai/oauth/claude-code-client-metadata',
    ]) {
      expect(clientIdProblem(id, ISSUER, BETA_CLIENT_HOSTS)).toBeNull();
    }
    expect(
      clientIdProblem('https://claude.ai.evil.example/client', ISSUER, BETA_CLIENT_HOSTS),
    ).toBe('host_not_allowed');
    expect(clientIdProblem('https://evil.example/claude.ai', ISSUER, BETA_CLIENT_HOSTS)).toBe(
      'host_not_allowed',
    );
  });

  it.each([
    ['http://client.example/app', 'not_https'],
    ['https://user:pw@client.example/app', 'credentials'],
    ['https://client.example/app#x', 'fragment'],
    ['https://client.example/', 'no_path'],
    ['https://client.example', 'no_path'],
    ['https://client.example/a/../b', 'dot_segment'],
    ['https://client.example/./b', 'dot_segment'],
    ['https://CLIENT.example/app', 'not_canonical'],
    ['https://client.example/a b', 'not_canonical'],
    ['https://client.example:8443/app', 'port'],
    ['https://127.0.0.1/app', 'ip_literal'],
    ['https://[::1]/app', 'ip_literal'],
    ['https://169.254.169.254/latest', 'ip_literal'],
    // The URL parser rewrites these to 127.0.0.1, so they are not written canonically.
    ['https://0x7f000001/app', 'not_canonical'],
    ['https://127.1/app', 'not_canonical'],
    ['https://localhost/app', 'local_name'],
    ['https://metadata/app', 'local_name'],
    ['https://db.internal/app', 'local_name'],
    ['https://printer.local/app', 'local_name'],
    ['https://voxsol.app/client', 'own_issuer'],
    ['not a url', 'not_a_url'],
    [`https://client.example/${'a'.repeat(300)}`, 'not_a_url'],
  ])('refuses %s: %s', (value, problem) => {
    expect(check(value)).toBe(problem);
  });
});

describe('public addresses', () => {
  it.each(['160.79.104.10', '8.8.8.8', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e'])(
    '%s is public',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '192.0.2.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::a9fe:a9fe',
    '2001:db8::1',
    '2002:7f00:1::1',
    '2001::1',
    'ff02::1',
    'claude.ai',
    '',
  ])('%s is not', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});
