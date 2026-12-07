import { describe, expect, it } from 'vitest';
import { fetchClientMetadata, MAX_DOCUMENT_BYTES } from '../client-metadata';
import {
  CLAUDE,
  CLAUDE_CODE,
  claudeInternet,
  fakeInternet,
  ISSUER,
  jsonDocument,
  metadataDeps,
  PUBLIC_ADDRESS,
  type Site,
} from './support';

const CLIENT = 'https://client.example/oauth/metadata';
const DOCUMENT = {
  client_id: CLIENT,
  client_name: 'Example',
  redirect_uris: ['https://client.example/callback'],
};

/** One client host serving `answer` at its document's path, on an open server. */
function serving(answer: () => Response, addresses: readonly string[] = [PUBLIC_ADDRESS]) {
  const site: Site = { addresses, paths: { '/oauth/metadata': answer } };
  const internet = fakeInternet({ 'client.example': site });
  return {
    internet,
    fetch: () => fetchClientMetadata(CLIENT, ISSUER, metadataDeps(internet, 'any')),
  };
}

describe("Claude's own documents", () => {
  it('are accepted as served, fetched from the address the check approved', async () => {
    const internet = claudeInternet();
    const deps = metadataDeps(internet);
    expect(await fetchClientMetadata(CLAUDE.clientId, ISSUER, deps)).toEqual({
      ok: true,
      metadata: {
        clientId: CLAUDE.clientId,
        claimedName: 'Claude',
        redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
      },
    });
    expect((await fetchClientMetadata(CLAUDE_CODE.clientId, ISSUER, deps)).ok).toBe(true);
    expect(internet.fetches).toEqual([
      { url: CLAUDE.clientId, address: PUBLIC_ADDRESS },
      { url: CLAUDE_CODE.clientId, address: PUBLIC_ADDRESS },
    ]);
  });

  it('are refused from any other host in the beta, without a lookup or a fetch', async () => {
    const { internet } = serving(jsonDocument(DOCUMENT));
    const result = await fetchClientMetadata(CLIENT, ISSUER, metadataDeps(internet));
    expect(result).toEqual({ ok: false, problem: 'host_not_allowed' });
    expect(internet.resolve).not.toHaveBeenCalled();
    expect(internet.transport).not.toHaveBeenCalled();
  });
});

describe('server-side request forgery', () => {
  it.each([
    [['10.0.0.5']],
    [['169.254.169.254']],
    [['127.0.0.1']],
    [[PUBLIC_ADDRESS, '192.168.0.10']],
    [['::ffff:127.0.0.1']],
  ])('refuses a name that resolves to %j, and never connects', async (addresses) => {
    const { internet, fetch } = serving(jsonDocument(DOCUMENT), addresses);
    expect(await fetch()).toEqual({ ok: false, problem: 'private_address' });
    expect(internet.transport).not.toHaveBeenCalled();
  });

  it('refuses a name that does not resolve', async () => {
    const internet = fakeInternet({});
    const result = await fetchClientMetadata(CLIENT, ISSUER, metadataDeps(internet, 'any'));
    expect(result).toEqual({ ok: false, problem: 'unresolvable' });
  });

  it.each([301, 302, 303, 307, 308])('does not follow a %i redirect', async (status) => {
    const { fetch } = serving(
      () => new Response(null, { status, headers: { location: 'http://169.254.169.254/' } }),
    );
    expect(await fetch()).toEqual({ ok: false, problem: 'redirected' });
  });

  it('refuses a response the transport reached through a redirect', async () => {
    const redirected = () => {
      const response = jsonDocument(DOCUMENT)();
      Object.defineProperty(response, 'redirected', { value: true });
      return response;
    };
    expect(await serving(redirected).fetch()).toEqual({ ok: false, problem: 'redirected' });
  });
});

describe('what comes back', () => {
  it('needs a 200 with a JSON type', async () => {
    expect(await serving(jsonDocument(DOCUMENT, { status: 201 })).fetch()).toMatchObject({
      problem: 'status',
    });
    const html = jsonDocument(DOCUMENT, { contentType: 'text/html' });
    expect(await serving(html).fetch()).toMatchObject({ problem: 'content_type' });
  });

  it('reads at most 5 KB, whether the size is declared or only streamed', async () => {
    const big = { ...DOCUMENT, client_name: 'x', padding: 'y'.repeat(MAX_DOCUMENT_BYTES) };
    expect(await serving(jsonDocument(big)).fetch()).toMatchObject({ problem: 'too_large' });
    const streamed = () => {
      const bytes = new TextEncoder().encode(JSON.stringify(big));
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          for (let at = 0; at < bytes.length; at += 1000)
            controller.enqueue(bytes.slice(at, at + 1000));
          controller.close();
        },
      });
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    };
    expect(await serving(streamed).fetch()).toMatchObject({ problem: 'too_large' });
  });

  it('gives up at the deadline: a body that never ends, and a server that never answers', async () => {
    const deadline = new AbortController();
    const stalled = () => {
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode('{"client_id":'));
          deadline.abort();
        },
      });
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    };
    const { internet } = serving(stalled);
    const deps = metadataDeps(internet, 'any', () => deadline.signal);
    expect(await fetchClientMetadata(CLIENT, ISSUER, deps)).toMatchObject({ problem: 'timed_out' });

    const silent = new AbortController();
    silent.abort();
    const hanging = {
      ...metadataDeps(internet, 'any', () => silent.signal),
      transport: () => Promise.reject(new DOMException('aborted', 'AbortError')),
    };
    expect(await fetchClientMetadata(CLIENT, ISSUER, hanging)).toMatchObject({
      problem: 'timed_out',
    });
  });

  it.each([
    [
      'another client_id',
      { ...DOCUMENT, client_id: 'https://client.example/other' },
      'client_id_mismatch',
    ],
    [
      'a client secret method',
      { ...DOCUMENT, token_endpoint_auth_method: 'client_secret_basic' },
      'auth_method',
    ],
    [
      'no authorization_code grant',
      { ...DOCUMENT, grant_types: ['client_credentials'] },
      'grant_types',
    ],
    ['no code response type', { ...DOCUMENT, response_types: ['token'] }, 'grant_types'],
    [
      'a javascript: redirect',
      { ...DOCUMENT, redirect_uris: ['javascript:alert(1)'] },
      'redirect_uris',
    ],
    [
      'a plain http redirect',
      { ...DOCUMENT, redirect_uris: ['http://client.example/cb'] },
      'redirect_uris',
    ],
    [
      'a redirect the parser would rewrite',
      { ...DOCUMENT, redirect_uris: ['https://Client.example/cb'] },
      'redirect_uris',
    ],
    [
      'a redirect with a fragment',
      { ...DOCUMENT, redirect_uris: ['https://client.example/cb#x'] },
      'redirect_uris',
    ],
    ['no redirect at all', { ...DOCUMENT, redirect_uris: [] }, 'malformed'],
    ['no name', { client_id: CLIENT, redirect_uris: DOCUMENT.redirect_uris }, 'malformed'],
    ['a name of control characters only', { ...DOCUMENT, client_name: '‮​' }, 'malformed'],
  ])('refuses a document with %s', async (_name, document, problem) => {
    expect(await serving(jsonDocument(document)).fetch()).toEqual({ ok: false, problem });
  });

  it('refuses bytes that are not UTF-8 JSON', async () => {
    const latin1 = () =>
      new Response(new Uint8Array([0x7b, 0xff, 0x7d]), {
        headers: { 'content-type': 'application/json' },
      });
    expect(await serving(latin1).fetch()).toMatchObject({ problem: 'malformed' });
  });

  it('keeps a look-alike name only as a claim, stripped of direction overrides and cut short', async () => {
    const spoof = { ...DOCUMENT, client_name: `Claude‮ (official)${'!'.repeat(100)}` };
    const result = await serving(jsonDocument(spoof)).fetch();
    expect(result.ok && result.metadata.claimedName).toBe(`Claude (official)${'!'.repeat(47)}`);
  });
});
