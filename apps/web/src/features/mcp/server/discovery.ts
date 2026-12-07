import 'server-only';
import type { McpConfig } from './config';
import { SCOPES } from './scopes';

/** Public documents; Claude itself keeps them for about five minutes. */
const CACHEABLE = { 'Cache-Control': 'public, max-age=300' };

/**
 * RFC 9728 protected resource metadata for the MCP endpoint, served at
 * /.well-known/oauth-protected-resource/mcp (the path-aware form, which the
 * 401 challenge names and which Claude tries first). `resource` is exactly
 * the URL the user gives Claude; the one authorization server is our own
 * issuer (Claude uses only the first entry).
 */
export function protectedResourceMetadata(config: McpConfig) {
  return {
    resource: config.resource,
    authorization_servers: [config.issuer],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'VoxSol',
  };
}

/**
 * RFC 8414 authorization server metadata, at
 * /.well-known/oauth-authorization-server. What each line is for:
 * - `client_id_metadata_document_supported` with `none` as the only token
 *   endpoint auth method: together, the signal for Claude and Claude Code
 *   to identify themselves by their metadata documents rather than register
 *   (Claude's authentication guide). So there is no registration endpoint.
 * - `code_challenge_methods_supported`: without it MCP clients must refuse
 *   to proceed; S256 only.
 * - `authorization_response_iss_parameter_supported`: every authorization
 *   response carries `iss` (RFC 9207), which the metadata document draft
 *   requires and which defeats mix-up between authorization servers.
 * - No `offline_access`: Claude would append it to every request.
 */
export function authorizationServerMetadata(config: McpConfig) {
  return {
    issuer: config.issuer,
    authorization_endpoint: config.endpoints.authorize,
    token_endpoint: config.endpoints.token,
    revocation_endpoint: config.endpoints.revoke,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    scopes_supported: [...SCOPES],
    authorization_response_iss_parameter_supported: true,
  };
}

export function protectedResourceMetadataResponse(config: McpConfig): Response {
  return Response.json(protectedResourceMetadata(config), { headers: CACHEABLE });
}

export function authorizationServerMetadataResponse(config: McpConfig): Response {
  return Response.json(authorizationServerMetadata(config), { headers: CACHEABLE });
}
