import { CONFIG } from './support';

/**
 * JSON-RPC to /mcp written out by hand, the way each generation of client
 * sends it, so the tests show the wire and not a client library's view.
 */
const MODERN = '2026-07-28';
const LEGACY = '2025-11-25';

const ACCEPT = 'application/json, text/event-stream';

function post(token: string | null, body: unknown, headers: Record<string, string>): Request {
  return new Request(CONFIG.resource, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: ACCEPT,
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

/** A 2026-07-28 request: no handshake; the version and capabilities ride in every request's `_meta`. */
export function modernRequest(
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Request {
  const meta = {
    'io.modelcontextprotocol/protocolVersion': MODERN,
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'voxsol-test', version: '1.0.0' },
  };
  const name: Record<string, string> =
    typeof params.name === 'string' ? { 'mcp-name': params.name } : {};
  return post(
    token,
    { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } },
    { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...name, ...headers },
  );
}

/** A 2025-era request, as hosted Claude (2025-11-25 authorization) sends it. */
export function legacyRequest(
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
): Request {
  const version: Record<string, string> =
    method === 'initialize' ? {} : { 'mcp-protocol-version': LEGACY };
  return post(token, { jsonrpc: '2.0', id: 1, method, params }, version);
}

export function legacyInitialize(token: string | null): Request {
  return legacyRequest(token, 'initialize', {
    protocolVersion: LEGACY,
    capabilities: {},
    clientInfo: { name: 'claude-ai', version: '0.1.0' },
  });
}

/** The JSON-RPC message in a response, whether sent as JSON or as one server-sent event. */
export async function rpcMessage(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if ((response.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    return JSON.parse(data.at(-1) ?? '{}') as Record<string, unknown>;
  }
  return JSON.parse(text) as Record<string, unknown>;
}
