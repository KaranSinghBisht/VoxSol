import { describe, expect, it } from 'vitest';
import { mcpConfig } from '../config';
import {
  authorizationServerMetadataResponse,
  protectedResourceMetadataResponse,
} from '../discovery';
import { oauthParts } from './harness';
import { modernRequest } from './mcp-client';
import { CONFIG } from './support';

describe('discovery, as Claude walks it', () => {
  it('starts with a 401 whose challenge names the path-aware resource metadata and the scopes', async () => {
    const response = await oauthParts().mcp(modernRequest(null, 'server/discover'));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://voxsol.app/.well-known/oauth-protected-resource/mcp", scope="read propose"',
    );
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });

  it('serves protected resource metadata naming exactly the MCP URL and our one issuer', async () => {
    const response = protectedResourceMetadataResponse(CONFIG);
    expect(await response.json()).toEqual({
      resource: 'https://voxsol.app/mcp',
      authorization_servers: ['https://voxsol.app'],
      scopes_supported: ['read', 'propose'],
      bearer_methods_supported: ['header'],
      resource_name: 'VoxSol',
    });
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
  });

  it('serves authorization server metadata that makes Claude use its metadata document, not registration', async () => {
    const metadata = (await authorizationServerMetadataResponse(CONFIG).json()) as Record<
      string,
      unknown
    >;
    expect(metadata).toEqual({
      issuer: 'https://voxsol.app',
      authorization_endpoint: 'https://voxsol.app/oauth/authorize',
      token_endpoint: 'https://voxsol.app/oauth/token',
      revocation_endpoint: 'https://voxsol.app/oauth/revoke',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      scopes_supported: ['read', 'propose'],
      authorization_response_iss_parameter_supported: true,
    });
    // Claude falls back to registration without these two, and appends offline_access if listed.
    expect(metadata).not.toHaveProperty('registration_endpoint');
    expect(JSON.stringify(metadata)).not.toContain('offline_access');
  });

  it('builds every URL from one origin and refuses anything that is not exactly one', () => {
    expect(mcpConfig('https://voxsol.app/', ['read'])).toBeNull();
    expect(mcpConfig('https://voxsol.app/mcp', ['read'])).toBeNull();
    expect(mcpConfig('http://voxsol.app', ['read'])).toBeNull();
    expect(mcpConfig('http://localhost:3000', ['read'])?.resource).toBe(
      'http://localhost:3000/mcp',
    );
  });
});
