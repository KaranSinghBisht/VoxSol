# The Claude connection (MCP): sign-in spike

A spike (7 Dec 2026): how should Claude sign users in to VoxSol's MCP server, and does the planned stack (`mcp-handler` plus Better Auth with its MCP and CIMD plugins, bridged to Privy) really work? This folder holds a working skeleton of the answer, as framework-free functions (a `Request` in, a `Response` out, every dependency passed in), and the Vitest tests that prove it end to end in process, with no network. Nothing here is reachable on the site: there is no file under `apps/web/src/app/`, and no migration. This README is the findings document. A security review (7 Dec) agreed with the recommendation, with conditions; its fixes are in, and its conditions for routing are listed under "Before this is routed".

## Recommendation

**Do not use Better Auth or `mcp-handler`. Write the authorization server ourselves, as this folder does (about 900 lines of code, 1,350 with comments), store tokens as SHA-256 hashes in `@voxsol/db`, and serve the protocol with the official MCP TypeScript SDK, `@modelcontextprotocol/server` 2.4.0.** What Claude needs is small: a way to identify the client, PKCE with S256, the `resource` parameter, rotating refresh tokens, and a 401 that points at our metadata. In the beta the two clients are known in advance, so they are compiled into a registry (`server/clients.ts`) and no client document is ever fetched. The "bridge to Privy" needs no library: the consent page's calls are ordinary user routes built with the route kit, so the verified Privy access token is the sign-in, with no cookie session and no new secret. Better Auth is not clearly safer for this: its 2026 advisories are exactly the bugs that matter here (one authorization code redeemed twice by parallel requests, forked refresh tokens under concurrent refreshes, plain PKCE in its old OIDC plugin), two issues that bite this design are open on its current release (#11949, #12087), it adds a cookie session on a site that has none, and about 24 packages. `mcp-handler` 2.5.0 is a thin wrapper around the SDK's own `createMcpHandler`; what it adds (an auth wrapper that serves requests with no token unless told otherwise and builds the metadata URL from `X-Forwarded-Host`, a body that bypasses the SDK's size cap, `console.error` logging) is what VoxSol must not have.

### The three findings most likely to change the plan

1. **No Dynamic Client Registration, no fetching, two clients.** Claude "normally selects" a Client ID Metadata Document when the server advertises `client_id_metadata_document_supported: true` and `none` as a token endpoint auth method (after organisation, portal and Anthropic-held clients, and with an exception for `private_key_jwt`). Both Claude's and Claude Code's documents are on claude.ai. The draft lets a server know a client "by other means, such as by pre-registering", so the beta registers exactly those two client IDs, each with its exact redirect URIs and its highest scope, and fetches nothing: no `/register`, no server-side request to anyone. Whether Claude Code picks the metadata document or registration against this server is unproven (below).
2. **The Privy bridge is the route kit, not Better Auth.** The consent page posts to `/api/mcp/consent/details` and `/api/mcp/consent` with the Privy access token, like every other user route. Tokens are opaque and looked up on every use, so Revoke in "Connected apps" takes effect on the next request, and no signing key exists to steal.
3. **`mcp-handler` is dropped for the SDK it wraps, and both protocol generations work.** Claude Code speaks MCP 2026-07-28; which revision hosted Claude negotiates is documented nowhere (2025-era is a guess from its 2025 authorization specs). The SDK's `createMcpHandler` serves both statelessly from one per-request server; `get_limits` is called both ways in the tests.

Decided in review: **Claude Code gets `read` only in the beta.** Its callback is a loopback port on the user's machine, where any local program can listen using Claude Code's public client ID, so the server cannot tell them apart. Hosted Claude, whose callback is claude.ai's own, may get `propose`. Revisit after the outside review.

## What the tests establish

Run with `pnpm --filter @voxsol/web test src/features/mcp` (127 tests, a few seconds; two files start the in-process Postgres for the route kit). The OAuth store is a test double in memory (`server/test/memory-store.ts`) with a clock the tests move by hand; the users, the Privy tokens and the consent routes are the real ones from the route kit's test support.

| File                                        | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discovery.test.ts`                         | `/mcp` without a token answers 401 with `WWW-Authenticate: Bearer resource_metadata="https://voxsol.app/.well-known/oauth-protected-resource/mcp", scope="read propose"`. The protected-resource metadata names exactly `https://voxsol.app/mcp` and our one issuer. The authorization-server metadata advertises CIMD with `none`, PKCE S256, RFC 9207 `iss` and revocation, and has no `registration_endpoint` and no `offline_access` (Claude appends it to every request when listed). The configuration accepts exactly one origin.                                                                                                                                                                                                                                                                                                                       |
| `authorize.test.ts`                         | A good request is stored under the hash of a random handle, and the browser goes to `/connect#request=<handle>`: the handle is only in the fragment, which no server or log sees. Claude Code is offered `read` only, on any loopback port, marked as cut. Every failure before the client and its redirect are known goes to our own error page, never to the client: an unknown client, any other file on claude.ai, Claude's client ID with a port or trailing slash, an unlisted redirect, Claude's redirect on another port or with a query, another path on claude.ai, a look-alike, a loopback redirect for hosted Claude, Claude Code's loopback with another path, a query, another host, https or `[::1]`, a repeated parameter, a client removed from the registry. Later failures go back to the checked redirect with `state` and `iss`.          |
| `consent.test.ts`                           | Both consent calls need a Privy token and a user who has completed first use. The screen shows the registered name, the client ID's host and the redirect host, and flags a loopback redirect. The first user to open a request owns it; a second can neither see nor decide it. A call from another origin is refused (403), and one without the token (401). Approval returns the exact redirect with `code`, `state` and `iss`; unticking `propose` grants `read`; Claude Code asking for and even ticking `propose` is refused and gets `read` (its token response says `read`); a new consent replaces the user's earlier grant to the same client and the old tokens stop; approval without `read` is refused and the request stays decidable; denial returns `access_denied` and stores no grant; a request is decided once, and not after ten minutes. |
| `token.test.ts`                             | The exchange issues opaque `vxs_at_` and `vxs_rt_` tokens (`expires_in` 600, the granted scopes, `no-store`); only hashes are stored. A wrong verifier, another client, another redirect or another resource is refused, uses the code up and revokes its grant at once. A second use of a code revokes the tokens the first issued. Reuse and mismatches are logged as `mcp.code_reused` and `mcp.code_mismatch` with the grant ID and no token. A grant revoked between redeeming the code and saving tokens gets no tokens. Codes expire after a minute. JSON bodies, client secrets, Basic authentication, repeated names, bodies over 4 KiB, a declared length over the cap (refused before a byte is read), a body that stalls past the deadline, GETs and other grant types (Claude's `jwt-bearer` among them) are refused.                             |
| `refresh.test.ts`                           | Each refresh returns a new pair and retires the old refresh token. A retired token coming back, whoever presents it first, revokes the whole grant and is logged as `mcp.refresh_reused`. Another client's refresh and another resource are refused without using the token up. Access tokens lapse after ten minutes, refresh tokens after thirty days.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `mcp-endpoint.test.ts`                      | `get_limits` through the protocol as a 2026-07-28 request (one JSON answer) and as a 2025-11-25 client (initialize, then calls with no session). Bodies over 64 KiB are refused with 413 in both generations. The per-user budget is charged after the token and answers 429. Refused with the challenge: no token, garbage, an unknown token, Basic, an expired token, a token its client revoked (RFC 7009), a token issued for another resource. A Privy access token is refused by its shape without any lookup, and an MCP access token is refused by the app's own API. Another site's `Origin` is refused before the token is read.                                                                                                                                                                                                                     |
| `flow.test.ts`                              | The whole journey: the 401, the two documents, the authorize redirect, a Privy-signed-in user on the consent page, the code exchange, `initialize` and `get_limits`, expiry and refresh, Connected apps (another user cannot revoke), Revoke, then `/mcp` and refresh refused at once. Then Claude Code end to end over 2026-07-28: it asks for `propose`, the user ticks it, it is refused, `read` is granted and survives refresh.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `memory-store.test.ts`, `store-contract.ts` | The store's contract as a reusable suite (`describeStoreContract(name, factory)`), run today against the in-memory double; the Postgres store must pass it unchanged. Requests: first-user claim, taken once, expiry. Codes: single use, a second use revokes the grant and its tokens, expiry without revoking, invalid once the grant is revoked. Refresh: single rotation, reuse revokes, another client cannot consume it, expiry. Grants: access-token expiry, a 90-day absolute lifetime however often refreshed, listing newest first per user, revocation only by the user or the client, and a new consent replacing the user's earlier grant to the same client only.                                                                                                                                                                                |
| `scopes.test.ts`                            | Scopes are read generously and always include `read`; the offer never exceeds the client's ceiling; the registry knows a client only by its exact client ID; redirect matching is exact (trailing slash, query, port, case, `:443`) except a loopback port; a redirect over 512 characters is refused even when registered; secrets are 256 random bits behind a kind prefix; the PKCE check accepts only a verifier of RFC 7636's shape whose S256 is the challenge, never the challenge itself or a hash match of a malformed verifier.                                                                                                                                                                                                                                                                                                                      |

### Mutation check

Each check below was deleted or weakened once and the suite was run; it failed every time. Registry and scopes: exact client ID, Claude Code's `read` ceiling, the scope ceiling, approval within the offer. Redirects: the 512-character limit, credentials and fragment, canonical form, loopback-only port relaxation. Authorize: no redirect for an unknown client, registered redirect, S256 only, resource, repeated parameters, `iss` on errors, the handle in the fragment. Consent: the scope check, onboarding, `iss` on the code, the grant lifetime passed to the store. Token: client, redirect and PKCE binding, revoke on a bad exchange, refresh resource, `saveTokens` refusing a revoked grant, the three reuse and mismatch log lines. Secrets and forms: the verifier shape, no client secret, no Basic, no repeated names, the declared length, the stream deadline, the streamed size. Endpoint: the access-token shape, the audience, the Origin check, the budget, the 64 KiB body cap, tools only for a token with `read`. 48 mutations in all; the script is kept out of the repository.

**The rest mutated the test double, not production code.** Single-use codes, revoke on reuse, the first-user claim, refresh client binding, the absolute grant lifetime, consent replacing a grant, and access-token expiry were proven by mutating `test/memory-store.ts`. Until the Postgres store is written and passes `store-contract.ts` (plus its own two-connection races on code redemption and refresh), those properties exist only in the double.

## What Claude requires (question 1)

All read 7 Dec 2026.

- **Transport and versions.** "Use Streamable HTTP… Claude also supports the legacy HTTP+SSE transport, which is being deprecated" and "Claude follows the 2025-03-26, 2025-06-18, and 2025-11-25 authorization specifications" ([building](https://claude.com/docs/connectors/building)). Which MCP protocol revision hosted Claude negotiates is not documented; this server serves both. Claude Code's v2 runtime "adds MCP protocol revision 2026-07-28" ([Claude Code MCP](https://code.claude.com/docs/en/mcp)). No page says whether hosted Claude keeps `Mcp-Session-Id`; this server issues none.
- **Discovery.** "A `401` is required to start sign-in, and Claude ignores a `WWW-Authenticate` header on a `200` response." Without the pointer it probes `/.well-known/oauth-protected-resource/<your-mcp-path>` first, then the root. `resource` must "equal the URL as the user enters it in Claude, including any path component". With several authorization servers, "Claude uses the first entry and doesn't fall back" ([authentication](https://claude.com/docs/connectors/building/authentication)). RFC 8414 first, then OpenID discovery ([troubleshooting](https://claude.com/docs/connectors/building/troubleshooting)); metadata cached "with a staleness window of about five minutes" ([lazy authentication](https://claude.com/docs/connectors/building/lazy-authentication)).
- **Client identification.** "Claude normally selects CIMD only when your authorization server metadata advertises both `"client_id_metadata_document_supported": true` and `"none"` in `token_endpoint_auth_methods_supported`, and otherwise falls back to DCR" ([authentication](https://claude.com/docs/connectors/building/authentication)); clients configured by an organisation, a portal or held by Anthropic come first, and listing `private_key_jwt` brings in Claude's `/confidential_client` document. Claude's client ID is `https://claude.ai/oauth/mcp-oauth-client-metadata` ([enterprise-managed auth](https://claude.com/docs/connectors/building/enterprise-managed-auth)), with one redirect, `https://claude.ai/api/mcp/auth_callback`. Claude Code's is `https://claude.ai/oauth/claude-code-client-metadata`, with `http://localhost/callback` and `http://127.0.0.1/callback`. "Claude Code also supports servers that use a Client ID Metadata Document (CIMD)… and discovers these automatically", but registration is still its documented default path and no page says which wins ([Claude Code MCP](https://code.claude.com/docs/en/mcp)). A client ID can be typed into a custom connector's advanced settings ([add unlisted](https://claude.com/docs/connectors/custom/add-unlisted)) or passed to Claude Code with `--client-id` and `--callback-port`.
- **PKCE, resource, scopes.** "Claude includes a PKCE `code_challenge` with `code_challenge_method=S256` on every authorization request." "Claude sends the RFC 8707 `resource` parameter on authorization and token requests, set to the canonical form of your MCP server URL." It asks for the 401's `scope`, else `scopes_supported`, and "also appends `offline_access` when your authorization server metadata lists it". A 403 with `error="insufficient_scope"` makes hosted Claude re-authorize; Claude Code "requests the pinned scopes rather than the scope the server named" ([lazy authentication](https://claude.com/docs/connectors/building/lazy-authentication), [Claude Code MCP](https://code.claude.com/docs/en/mcp)).
- **Redirect URIs.** Hosted Claude (web, desktop, mobile, Cowork): "register exactly this redirect URI: `https://claude.ai/api/mcp/auth_callback`". Claude Code: "an RFC 8252 loopback redirect on an ephemeral port that varies per session… match both with the port component ignored" ([authentication](https://claude.com/docs/connectors/building/authentication)).
- **Tokens.** "Claude refreshes tokens reactively on a `401` response, and proactively up to five minutes before the stored expiry"; refresh failures must be `invalid_grant`; "Rotate refresh tokens for public-client connections"; form bodies at the token endpoint ([authentication](https://claude.com/docs/connectors/building/authentication)).
- **Limits.** 10 seconds per discovery, registration and token call, 30 per refresh ([authentication](https://claude.com/docs/connectors/building/authentication)); 240 seconds and about 150,000 characters per tool call ([building](https://claude.com/docs/connectors/building)); "Connectors are IPv4-only"; no non-default port ([support](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)). Custom connectors on Free (one), Pro, Max, Ultra, Team and Enterprise; mobile installation in beta.
- **Where requests come from.** "Claude's servers fetch the authorization server's metadata… and exchange the authorization code for tokens… These requests come from Anthropic's network"; "The member's browser is redirected to the authorization endpoint" ([MCP tunnels](https://claude.com/docs/connectors/mcp-tunnels/oauth)); ranges `160.79.104.0/21` and `153.61.208.0/20` ([IP addresses](https://platform.claude.com/docs/en/api/ip-addresses)). Every Claude user shares those addresses, so `/mcp` budgets are per user, and per-IP limits on `/oauth/*` must allow for them. Claude Code connects from the user's machine.
- **Install.** `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=NAME&connectorUrl=ENCODED_URL` only prefills the form ([directory vs custom](https://claude.com/docs/connectors/building/directory-vs-custom)); `claude mcp add --transport http voxsol https://voxsol.app/mcp`.

From the MCP specification (2026-07-28 is current; [versioning](https://modelcontextprotocol.io/specification/versioning), [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration), [security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations), [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [security best practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices), [CIMD draft 03](https://www.ietf.org/archive/id/draft-ietf-oauth-client-id-metadata-document-03.txt), all read 7 Dec 2026): servers "MUST validate that access tokens were issued specifically for them" and "MUST NOT accept or transit any other tokens"; "If `code_challenge_methods_supported` is absent… MCP clients MUST refuse to proceed"; public clients' refresh tokens "MUST" rotate; DCR is "deprecated as of protocol version 2026-07-28". `iss` in the authorization response is a SHOULD in the MCP spec (expected to become a MUST) and a MUST in the CIMD draft; this server always sends it. The draft's 5 KB is a recommended maximum read. The transport spec: "If the `Origin` header is present and invalid, servers MUST respond with HTTP 403 Forbidden". The best-practices page asks for per-client consent with CSRF protection and `frame-ancestors` or `X-Frame-Options: DENY`, exact redirect matching, and state handles bound to the authenticated user.

## Better Auth today (question 2)

Read 7 Dec 2026 from npm, the 1.7.29 and 1.7.30 tarballs, the [MCP plugin docs](https://better-auth.com/docs/plugins/mcp), the changelog at tag v1.7.30 and the [advisories](https://github.com/better-auth/better-auth/security/advisories); corrected by the security review.

- **Versions.** `better-auth`, `@better-auth/mcp`, `@better-auth/cimd` and `@better-auth/oauth-provider` 1.7.30 were published on 7 Dec 2026, too new for our rules; 19 `better-auth` publishes in 30 days. 1.7.30 fixes the CIMD Node transport crashing the process "on some Node releases" when a metadata host refuses the connection; an allowlist of client hosts prevents it on 1.7.29.
- **Which package.** `@better-auth/mcp` (since 1.7.0) wraps `@better-auth/oauth-provider`; the old `mcp` and `oidcProvider` plugins left `better-auth` in 1.7.0. S256 only, refresh rotation with family revocation on reuse (`mcp()` defaults to a 30-second reuse window), RFC 7009 revocation, RFC 7662 introspection, RFC 8414 and 9728 metadata, RFC 9207 `iss`. Refresh tokens only when `offline_access` is granted, which Claude asks for only if we list it. JWT access tokens by default; opaque tokens with introspection are documented (`disableJwtPlugin` plus `remoteVerify`), and only `requireMcpAuth` is JWT-only.
- **CIMD and DCR.** `@better-auth/cimd` fetches through a transport we supply or its Node one (DNS check, pinned connection, no redirects, 5 KB, 5 s, a cache). DCR is off by default. No per-redirect-host scope rule. Open on 1.7.30: #11949 (refused client URLs spend the shared fetch budget, so a flood locks out real clients) and #12087 (concurrent refreshes answer `invalid_grant`).
- **Tables.** `user`, `session`, `account`, `verification`, `jwks` and about seven OAuth tables, checked against the database at runtime. Tokens can be stored hashed.
- **No sign-in method of its own.** A custom endpoint would verify the Privy token, upsert a Better Auth `user`, create a session and set its cookie; resuming the authorization after sign-in (`oauth_query`) is documented. That adds a cookie session to voxsol.app, which has none today, and its CSRF surface.
- **Database.** Kysely inside; for postgres.js, `kysely-postgres-js` 5.1.0 from Kysely's own organisation; `kysely-pglite-dialect` 1.4.0 for PGlite.
- **Footprint and secret.** About 24 packages with the dialects, all MIT, no install scripts. `BETTER_AUTH_SECRET` signs the consent query and cookies and encrypts the JWKS private key: with the secret and the database's `jwks` row, anyone can mint MCP access tokens.
- **Advisories.** 49 repository advisories, the newest on 3 Nov 2026. The ones that matter here: GHSA-7w99-5wm4-3g79 (high: parallel requests redeem one code twice, fixed 1.6.11), GHSA-392p-2q2v-4372 (high: concurrent refreshes fork extra valid refresh tokens, fixed 1.6.11), GHSA-9h47-pqcx-hjr4 (high: plain PKCE in the old OIDC plugin), GHSA-p2fr-6hmx-4528 (tokens for APIs the user did not authorize, fixed 1.7.0-beta.4), and GHSA-965c-763c-88jm (critical: OAuth state usable as a magic link, fixed 1.7.7).

## `mcp-handler` today (question 3)

Read 7 Dec 2026 from the [npm package](https://www.npmjs.com/package/mcp-handler) 2.5.0 (published 1 Dec 2026) and its shipped code.

- A "Web-standard `(Request) => Promise<Response>` handler… Built on MCP SDK v2… one handler, both protocol generations". Peer dependency `@modelcontextprotocol/server` ^2.0.0, which admits SDK 2.0 to 2.2 with known advisories (found by the security review); own dependencies `chalk` and `commander` for its CLI. Apache-2.0, no install script.
- It calls the SDK's `createMcpHandler(..., { legacy: 'stateless' })`, adds OpenTelemetry spans, events and an experimental WebMCP bridge, and parses the whole body itself and passes it on parsed, which bypasses the SDK's body cap (the SDK: "Not applied to a body supplied as `parsedBody`").
- `withMcpAuth` defaults to `required = false`: no token, served unauthenticated. The audience check is the callback's job. The metadata URL comes from `X-Forwarded-Host` unless `resourceUrl` is passed. Unexpected errors go to `console.error` with the error object.
- **Verdict:** not used. The SDK's `createMcpHandler` (2.4.0, published 23 Oct 2026; dependencies `@modelcontextprotocol/core` 2.4.0 and zod 4, ajv bundled) runs behind our own bearer check, with a 64 KiB body cap.

## The alternatives (question 4)

|                           | Our own (this folder)                                                         | Better Auth 1.7                                                                                                                               | MCP SDK auth helpers                                                                             | `oidc-provider` 9.16                              | Cloudflare `workers-oauth-provider` 1.4 |
| ------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------- | --------------------------------------- |
| What Claude needs         | All of it, proven in tests                                                    | All of it, with `offline_access` listed                                                                                                       | Resource-server side only (`requireBearerAuth`, metadata routes); v2 has no authorization server | All of it, CIMD draft 03 included                 | All of it, CIMD included                |
| Code we own               | About 900 lines plus SQL                                                      | A Privy sign-in endpoint, consent page, root routes, about 11 tables matching its schema                                                      | The whole authorization server                                                                   | Koa mounting, adapters, interactions              | Porting off Workers KV                  |
| Dependencies added        | 2                                                                             | About 24                                                                                                                                      | 2                                                                                                | Koa, `debug` and its tree; 9.16.1 published today | None, but Workers KV                    |
| How a revoke takes effect | At once: every token is looked up                                             | At once with opaque tokens and introspection; JWTs at expiry                                                                                  | n/a                                                                                              | Configurable                                      | At once (KV)                            |
| What can go wrong         | Our own bugs (hence the contract suite, the race tests and an outside review) | Its 2026 advisories are this design's bug classes; #11949 and #12087 open; a cookie session; a secret that, with the `jwks` row, mints tokens | Nothing new; it is the part we use                                                               | Large surface for a two-scope server              | Workers-only                            |

## Threats

| Threat                                            | Where it is handled                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A hostile or look-alike client                    | Only two compiled client IDs, compared as whole strings; nothing is fetched, so no server-side request forgery and no client-chosen name or logo; the screen shows our own name for the client and the client ID's host (`authorize.test.ts`, `scopes.test.ts`).                                                                                                                                                                                           |
| Open redirects                                    | Exact redirect URIs per client; loopback matches any port and nothing else; every failure before the redirect is known goes to our own page (`authorize.test.ts`).                                                                                                                                                                                                                                                                                         |
| Consent forgery (CSRF) and clickjacking           | Both consent calls are kit POSTs: a Privy bearer token a cross-site page cannot attach, plus the Origin check (`consent.test.ts`). The page must keep the site's `frame-ancestors 'none'` and `X-Frame-Options: DENY` and decide only on the user's own tap.                                                                                                                                                                                               |
| Someone else deciding a request                   | Bound to the first signed-in user who opens it; the handle is 256 random bits, stored hashed, and travels in the URL fragment and POST bodies only, never in a logged URL.                                                                                                                                                                                                                                                                                 |
| A forwarded consent link                          | An attacker starts a connection in their own Claude and sends the victim the link; the victim, signed in, opens and approves it. The code goes to claude.ai with the attacker's `state`; unless claude.ai ties `state` to the browser session that started it, the attacker's Claude is connected to the victim's account. Only a real Claude can show this (below); the consent page must say "only continue if you just started connecting from Claude". |
| Authorization-code injection and mix-up           | PKCE S256 only; the code is bound to client, redirect, challenge and resource, used up on first try, and a failed or repeated use revokes the grant and is logged; `iss` on every authorization response (`token.test.ts`).                                                                                                                                                                                                                                |
| Audience confusion between `/mcp` and the app API | MCP tokens are opaque and shape-checked; Privy tokens are ES256 JWTs for the Privy app ID; each side refuses the other's (`mcp-endpoint.test.ts`).                                                                                                                                                                                                                                                                                                         |
| Refresh-token theft                               | Rotation with reuse detection revokes the grant and is logged; access tokens last ten minutes; a grant ends after 90 days whatever the refreshes; Revoke works at once (`refresh.test.ts`, `store-contract.ts`).                                                                                                                                                                                                                                           |
| A stolen database copy                            | Only SHA-256 hashes of 256-bit secrets: no usable token, and no key to mint one.                                                                                                                                                                                                                                                                                                                                                                           |
| A local program posing as Claude Code             | It can get Claude Code's grant if the user approves, but only `read` in the beta.                                                                                                                                                                                                                                                                                                                                                                          |
| Denial of service                                 | Bodies capped (4 KiB token form, 64 KiB MCP); a per-user budget on `/mcp`. Still needed before routing: per-IP limits on `/oauth/*` and a cap on pending rows.                                                                                                                                                                                                                                                                                             |
| A prompt-injected Claude with `propose`           | By design, not by this spike's code (no propose tool exists yet): a proposal is only a proposal the user approves in the app (a tap inside the allowance, the passkey above it); typed intents only; recipients are signed contacts; the browser check re-simulates. No scope can approve, sign, loosen a limit or add a contact. Propose tools must keep the plan's caps (3 pending, 10 an hour) and never echo attacker-controlled text back.            |

## If a fetched registry is ever needed

This spike first fetched client documents and was reviewed; the review found that a host allowlist (any path on claude.ai) is not an identity, and the fetching code was deleted. A later, open registry must: compare whole client IDs against what it accepts (or show an unknown client as unknown, with `read` at most); check the URL by the draft's section 3 (https, a path, no credentials, fragment or dot segments, no normalizing); resolve the name and refuse any special-use address; connect to the checked address only (node:https with a `lookup` that returns it, so DNS cannot change between check and connection); follow no redirect; read at most 5 KB within a deadline; require the document's `client_id` to equal the URL; never let a document's name or logo stand in for its host; rate-limit fetches without letting refused URLs spend the real clients' budget (Better Auth #11949); and decide `propose` by exact client and redirect, never by host.

## Draft SQL (for `@voxsol/db`, not migrated)

Times come from `voxsol.clock()`, as everywhere in `@voxsol/db`. Each `OAuthStore` method is one statement or one transaction, and the store must pass `test/store-contract.ts` unchanged.

```sql
create table voxsol.oauth_requests (
  handle_hash    text primary key check (handle_hash ~ '^[0-9a-f]{64}$'),
  client_id      text not null check (length(client_id) <= 256),
  client_name    text not null check (length(client_name) between 1 and 64),
  redirect_uri   text not null check (length(redirect_uri) <= 512),
  state          text check (length(state) <= 512),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource       text not null,
  offered        text[] not null check (offered <@ array['read','propose'] and 'read' = any(offered)),
  downgraded     boolean not null,
  user_id        uuid references voxsol.users(id) on delete cascade,
  expires_at     timestamptz not null
);

create table voxsol.oauth_grants (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references voxsol.users(id) on delete cascade,
  client_id    text not null,
  client_name  text not null,
  redirect_uri text not null,
  scopes       text[] not null check (scopes <@ array['read','propose'] and 'read' = any(scopes)),
  resource     text not null,
  created_at   timestamptz not null default voxsol.clock(),
  expires_at   timestamptz not null,  -- created_at + 90 days, never extended
  revoked_at   timestamptz
);
create index oauth_grants_live on voxsol.oauth_grants (user_id, client_id) where revoked_at is null;

create table voxsol.oauth_codes (
  code_hash      text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  grant_id       uuid not null references voxsol.oauth_grants(id) on delete cascade,
  redirect_uri   text not null,
  code_challenge text not null,
  expires_at     timestamptz not null,
  used_at        timestamptz
);

create table voxsol.oauth_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  grant_id   uuid not null references voxsol.oauth_grants(id) on delete cascade,
  kind       text not null check (kind in ('access', 'refresh')),
  expires_at timestamptz not null,
  retired_at timestamptz check (retired_at is null or kind = 'refresh')
);
create index oauth_tokens_grant on voxsol.oauth_tokens (grant_id);

-- A grant is live: revoked_at is null and expires_at > voxsol.clock().

-- claimPendingRequest: the first signed-in user owns it.
update voxsol.oauth_requests set user_id = coalesce(user_id, $2)
 where handle_hash = $1 and expires_at > voxsol.clock() and (user_id is null or user_id = $2)
 returning *;

-- takePendingRequest: once.
delete from voxsol.oauth_requests
 where handle_hash = $1 and user_id = $2 and expires_at > voxsol.clock() returning *;

-- createGrant, in one transaction: revoke the user's live grants to this client, insert the
-- grant (expires_at = clock() + lifetime) and its code.
update voxsol.oauth_grants set revoked_at = voxsol.clock()
 where user_id = $1 and client_id = $2 and revoked_at is null;

-- redeemCode, in one transaction. Lock the code and its grant first, so two redemptions queue.
select c.used_at, c.expires_at > voxsol.clock() as code_live, c.redirect_uri, c.code_challenge,
       g.*, (g.revoked_at is null and g.expires_at > voxsol.clock()) as grant_live
  from voxsol.oauth_codes c join voxsol.oauth_grants g on g.id = c.grant_id
 where c.code_hash = $1
   for update of c, g;
-- No row: 'invalid'.
-- used_at is not null: revoke the grant and answer 'reused' with its ID:
update voxsol.oauth_grants set revoked_at = voxsol.clock() where id = $grant and revoked_at is null;
-- Otherwise mark it used whatever follows:
update voxsol.oauth_codes set used_at = voxsol.clock() where code_hash = $1;
-- then 'ok' only if code_live and grant_live, else 'invalid' (nothing revoked).

-- saveTokens: insert only into a live grant (in one statement, or after locking the grant row).

-- rotateRefreshToken, in one transaction: lock the token and its grant; not found, not refresh,
-- grant not live or another client: 'invalid', nothing changed; retired: revoke the grant,
-- 'reused'; expired: 'invalid'; otherwise set retired_at and insert the next pair.
select t.retired_at, t.expires_at > voxsol.clock() as live, g.*
  from voxsol.oauth_tokens t join voxsol.oauth_grants g on g.id = t.grant_id
 where t.token_hash = $1 and t.kind = 'refresh'
   and g.revoked_at is null and g.expires_at > voxsol.clock() and g.client_id = $2
   for update of t, g;

-- findAccessToken: every request to /mcp.
select g.*, floor(extract(epoch from t.expires_at - voxsol.clock()))::int as expires_in
  from voxsol.oauth_tokens t join voxsol.oauth_grants g on g.id = t.grant_id
 where t.token_hash = $1 and t.kind = 'access' and t.expires_at > voxsol.clock()
   and g.revoked_at is null and g.expires_at > voxsol.clock();
```

Also: the app role reaches these tables only through such statements; the daily housekeeping job deletes expired requests, used or expired codes, expired tokens, and grants revoked or expired more than 30 days ago; `erase_user` is covered by the cascades; and the lane that writes the store adds audit kinds for connect, revoke, code reuse and refresh reuse (with client and grant IDs), written beside the log lines the token endpoint already emits.

## Environment variables

None new. There is no signing key or token secret: tokens are random and stored hashed. The live routes need what the route kit already uses (`NEXT_PUBLIC_PRIVY_APP_ID`, `DATABASE_URL`, the site origin), plus the `MCP_ENABLED` switch below.

## Before this is routed

The security review's conditions, all still open:

- The Postgres store, passing `store-contract.ts` unchanged, plus two-connection race tests on code redemption and on refresh (the PGlite tests cannot make transactions overlap).
- Per-IP rate limits on `/oauth/*` (allowing for Anthropic's shared ranges) and a cap on pending request rows.
- The shared budget (Upstash) on `/mcp`, instead of each instance's own.
- A server-only `MCP_ENABLED` switch, off by default, that turns every route here off at once (the plan's AI pause switch).
- Refusing to serve unless the site has exactly one origin (`siteOrigins`), so no preview mints tokens.
- The consent page: `frame-ancestors 'none'`, an explicit tap, nothing reflected from the request, the loopback warning, the "only continue if you just started connecting" line, English and Hindi.
- A 403 `insufficient_scope` answer before any propose tool exists.
- An outside review of this code, and a run of negative protocol tests against the deployed routes.
- A fresh look at a library if registration, JWTs or third-party clients are ever added.

Wiring, when it comes: `app/mcp/route.ts` (POST; 405 otherwise), the two `.well-known` routes, `app/oauth/{authorize,token,revoke}/route.ts`, `app/api/mcp/consent/{details/,}route.ts`, `app/api/mcp/apps/route.ts`, all on the Node runtime in `bom1`, with `proxy.ts` leaving `/mcp`, `/oauth` and `/.well-known` alone; the `/[locale]/connect` page and Connected apps in settings.

## What Karan does, and what only a real Claude can confirm

In dashboards: nothing for sign-in. No Privy change, no Anthropic registration. To test once routed: Claude, Settings, Connectors, "Add custom connector", `https://voxsol.app/mcp` (a Free plan allows one custom connector); `claude mcp add --transport http voxsol https://voxsol.app/mcp`, then `/mcp`.

Only a real client can confirm:

- Whether claude.ai ties `state` to the browser session that started the connection. If not, a forwarded consent link connects a victim's VoxSol account to an attacker's Claude, because the first signed-in user to approve is bound.
- Whether Claude Code uses its metadata document here or tries registration first (this server has no registration endpoint), and how it handles a read-only grant: the token response says `read`, and `tools/list` shows only read tools, so it should never meet a 403; our reading of its docs (it re-requests its pinned scopes on a 403) suggests that is the only case that would loop.
- Which protocol revision hosted Claude negotiates, and whether it sends an `Origin` header to `/mcp` (allowed: `https://claude.ai`, `https://claude.com`).
- Whether Claude ever refreshes twice at once with one refresh token; here that revokes the grant and the user reconnects (Better Auth #12087 is the same problem). The fix would be a few seconds' grace for the token just rotated.
- Privy sign-in, and a passkey prompt, inside Claude's sign-in window on desktop, iOS and Android.
- Token latency from `bom1` to Supabase in Mumbai against Claude's 10-second limit.
- What Claude shows as the connector's name, and how it presents a narrower grant than it asked for.

## Surprises

- Claude and Claude Code both publish metadata documents on claude.ai, so registration is not needed for hosted Claude; the research's "DCR for today's Claude" is out of date.
- A host allowlist is not a client identity: any file a user can place on claude.ai would have passed (the review's first finding).
- Claude's document declares a `jwt-bearer` grant; the token endpoint refuses it.
- `mcp-handler`'s auth wrapper serves a request with no token unless `required: true` is passed.
- The SDK's legacy (2025) leg answers with a one-event SSE stream even when JSON is asked for; the 2026 leg answers JSON.
- Better Auth issues refresh tokens only with `offline_access`, and Claude asks for it only if the server lists it.

## What the plan must change

- Section 3, "MCP server": "`/mcp` on our domain via the official MCP SDK; our own OAuth server with Claude and Claude Code pre-registered (no registration, nothing fetched), signing in through the route kit's Privy check; consent page in Hindi and English showing the client and where the code goes; `propose` for hosted Claude only in the beta, Claude Code read-only; Connected apps with Revoke, effective at once; a grant lasts at most 90 days".
- Section 4, stack: "MCP: @modelcontextprotocol/server 2.4.0; OAuth server in `apps/web/src/features/mcp`". Drop `mcp-handler` and Better Auth. Keys: no OAuth signing key exists.
- Section 5, "Someone steals a Claude connection token": ten-minute access tokens, rotating refresh tokens whose reuse revokes the connection, 90-day grants, Revoke at once.
- Section 6: the week-2 side spike "Better Auth bridged to Privy" is done (this); the MCP lane starts from this folder and the conditions above.
- Research F's architecture box: `/api/auth/*` becomes `/oauth/*` and `/api/mcp/*`; JWTs become opaque tokens.

## What this spike could not determine

- Anything a real Claude does (the list above).
- The SQL: drafted, not run. The contract suite runs against the in-memory double only.
- The SDK under Next.js 16's Turbopack build and on Vercel: nothing imports it from `app/` yet, so the build does not include it.
- Whether hosted Claude caches our metadata longer than five minutes.
