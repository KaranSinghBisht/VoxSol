# Security policy

VoxSol is a self-custody wallet. If you find a way to move funds, bypass a limit, or reach someone else's data, we want to hear about it first.

## Report a vulnerability privately

**Do not open a public issue, pull request or discussion for a vulnerability.**

Report it in one of these ways:

- **GitHub:** open a private report from this repository's [Security tab](https://github.com/KaranSinghBisht/VoxSol/security/advisories/new) ("Report a vulnerability").
- **Email:** support@voxsol.app.

Please include what you found, the steps to reproduce it, and the impact you expect. A proof of concept helps.

While testing, use your own accounts and wallets only. Do not access other people's data or funds, and do not run tests that could degrade the service for others.

## What happens next

We will acknowledge your report, keep you updated while we fix the issue, and credit you once it is fixed, if you would like that.

## Scope

- The code in this repository and the app at voxsol.app.
- v1 (tag `v1-hackathon`) is archived and out of scope.
- Issues in third-party services we use (such as Privy, Jupiter, Swig or Helius) should go to those projects. If one affects VoxSol users, please tell us too.

## Checks in CI

Every push runs these, and a failure stops the build:

- `pnpm audit --prod --audit-level=high` fails on any high or critical advisory in a production dependency, except the ones listed under `audit.ignore` in `pnpm-workspace.yaml`. Each is explained below.
- `pnpm smoke` runs after the production build. It starts `next start` and checks that every HTML page, including the 404 for a path with a file extension, carries a Content-Security-Policy whose nonce is on every `<script>` tag. It also checks that unknown `/api` paths answer in JSON, that the API refuses requests without a token and is never cached, and that public files are served as they are.

## Advisories

### GHSA-mrhx-c7xc-m3w5: zod, high (accepted: not reachable)

zod before 4.6.6 can run out of memory validating an oversized array against a schema with no length limit. VoxSol's own validation uses zod 4.6.7. The old copies, zod 3.22.4 and 3.25.76, come only from Privy's WalletConnect and Ethereum code. Every path `pnpm why zod` lists for them runs through `@privy-io/react-auth > @walletconnect/ethereum-provider > @reown/appkit`, then through AppKit's wallet package, viem, ox, abitype or Coinbase's `@coinbase/cdp-sdk`.

Evidence, checked on 3 Dec 2026 with Privy 3.52.1:

1. The production build ships neither copy. The server build's source maps name no module from a zod 3 folder: every viem, ox and abitype module in them is the copy built against zod 4.6.7. No server or browser chunk contains zod 3's own strings, such as `"ZodEffects"` or "in conjunction with custom error map".
2. The code that would use them is off. `apps/web/src/features/auth/privy-config.ts` turns off outside wallets and WalletConnect, and gives users no Ethereum wallet.

So `pnpm-workspace.yaml` ignores this advisory by its ID. Re-check on every Privy upgrade: remove the ignore, run `pnpm audit --prod` and `pnpm why zod`, then run `pnpm build` and confirm that both of these print nothing:

```sh
grep -rlE 'zod(@|%40)3\.' apps/web/.next
grep -rlF 'in conjunction with custom error map' apps/web/.next
```

### GHSA-37g9-w4hg-h9qr: ws, high (fixed)

viem 2.57.17, in Privy's Ethereum code, pins ws 8.21.0. An override in `pnpm-workspace.yaml` moves every ws 8 copy to 8.23.1. WalletConnect's ws 7.5.14 already has the backported fix. Remove the override once viem ships ws 8.23.0 or later.

### GHSA-mc5p-3gj7-h877: es-toolkit, high (fixed)

WalletConnect's own packages and Reown's AppKit, both in Privy's WalletConnect code, pin an es-toolkit before 1.53.1. Outside wallets are off. An override in `pnpm-workspace.yaml` moves every copy to 1.53.1. Remove the override once those packages ship that version or later.

## Content-Security-Policy: Privy's CAPTCHA

Privy can ask Cloudflare Turnstile for an invisible CAPTCHA before it sends a login code, so a script can't make Privy mail VoxSol-branded codes to any address. It is switched on in Privy's dashboard (App settings, Advanced); the app works with it on or off. For it the policy gains exactly one source:

- `frame-src https://challenges.cloudflare.com`: Turnstile's challenge runs in an iframe from that origin.

Nothing else was added, and why, checked on 7 Dec 2026 against Privy 3.52.1, `@marsidev/react-turnstile` 1.6.4 and Turnstile's live `api.js`:

- **script-src stays host-free.** Privy mounts an invisible Turnstile widget itself, in a hidden element, once it has started for a signed-out visitor (in VoxSol, after "Sign in" is tapped, since Privy loads lazily). Its Turnstile wrapper loads `https://challenges.cloudflare.com/turnstile/v0/api.js` through `@marsidev/react-turnstile`, which inserts the script with `document.createElement` from Privy's lazily loaded chunk. `'strict-dynamic'` trusts a script that a trusted script inserts, and CSP3 browsers ignore host sources whenever `'strict-dynamic'` is present, so a host there would change nothing.
- **The nonce goes to Privy.** `apps/web/src/features/auth/auth-provider.tsx` passes the page's nonce to `PrivyProvider` as `config.scriptNonce`, which Privy sets on that loader script only (Cloudflare's own advice: "Include your nonce in the `api.js` script tag"). It matters in browsers that know nonces but not `'strict-dynamic'`, such as Safari before 15.4. The nonce is read from the page's own scripts in the browser (`apps/web/src/security/page-nonce.ts`), not passed down from the server: switching language is a client-side navigation whose server render gets a new nonce the document's policy has never seen. Privy leaves `scriptNonce` out of the configuration it reports to its analytics.
- **connect-src needs nothing new.** Turnstile's only fetch from the page in normal use is pre-clearance, which goes to the page's own origin (`'self'`, as Cloudflare's CSP page says). After a failed challenge Turnstile may send an automatic troubleshooting report to `challenges.cloudflare.com` with `sendBeacon`; the policy blocks it, which is harmless.
- **No srcdoc frame.** Privy's type comment for `scriptNonce` mentions one; the `api.js` served on 7 Dec 2026 creates only iframes with a `challenges.cloudflare.com` address.
- **Not hCaptcha.** Privy also offers hCaptcha, which needs `hcaptcha.com` and `*.hcaptcha.com` in four directives and ignores `scriptNonce`. Choose Turnstile in the dashboard; switching provider needs a policy change first.

Re-check this on every Privy upgrade and when Privy's CSP guide changes.

## Content-Security-Policy: the browser's Solana RPC

Before any signature the browser checks the transaction on its own connection to Solana: it reads accounts and lookup tables and simulates there, never through VoxSol's server (PLAN.md section 2). For that, `connect-src` gains the origins of the configured endpoints, after Privy's, and nothing else:

- **The allowlist is code.** `ALLOWED_RPC_ORIGINS` in `apps/web/src/features/chain/endpoints.ts` holds every provider the check may use: PublicNode's origin alone today. A new provider is added by a reviewed commit. Whoever can set an environment variable can't point the independent check, or the policy, at a node of their own.
- **The list** is `NEXT_PUBLIC_SOLANA_RPC_URLS` (`apps/web/.env.example`), read per request on the server. It only picks among allowed origins (order, path, a domain-locked key); an entry on any other origin is dropped. `proxy.ts` writes the origins into the policy, and the CSP builder adds only allowlisted ones whatever it is passed, so no value can add a host or a directive. The home page passes the same list to the signed-in view, where `ChainProvider` filters it against the same constant, so a tampered prop can't add an endpoint either.
- **The default** is `https://solana-rpc.publicnode.com`, PublicNode's keyless endpoint, so with the variable unset the policy differs from before by that one origin. Solana's own public endpoint refuses requests that carry a website's `Origin`, and Helius's browser-safe URLs need a paid plan. It reads at most 10 accounts in a call (found 11 Dec 2026), so `json-rpc.ts` splits a longer read. Checked 7 Dec 2026: PublicNode's preflight allows `POST` with `content-type` from any origin, and it served `getLatestBlockhash`, `getMultipleAccounts` and `simulateTransaction` with an `accounts` list (`pnpm --filter @voxsol/web rpc:shape` prints the shapes).
- **Only https.** An entry with plain http, a user name or password or a fragment voids the whole list, as does a fourth entry. A list that is void, or that names no allowed origin, falls back to the compiled default: a mistake in a variable must not leave someone with no way to stop their AI allowance and bring the money home. The entry itself is never used, and its text is never logged.
- **What the browser sends.** JSON-RPC over `POST`, without cookies (`credentials: 'omit'`), without a referrer, following no redirect, with an 8-second timeout per endpoint and answers of at most 4 MB. Every answer is validated with zod before the checker sees it: integers are read exactly and must fit a u64, and a simulation must have run no earlier than the slot it was asked for. Only a network failure or a timeout (a body that stalls after the headers included) moves on to the next endpoint; an answer, a refusal included, is final, so nothing can shop for a node that says yes.
- **What it trusts.** The simulation comes from this provider (see "What the check does not protect against" in `packages/solana/README.md`): keep it separate from anything VoxSol's server controls.

**The cost, accepted.** Every page's `connect-src` now names a public mainnet RPC. A script injected into the page could use it to post data out, for example a transaction carrying a memo, signed by any key it holds, or simply parameters the provider logs. That is accepted because such a script could already do worse inside the page (ask Privy for a signature), the nonce policy with `'strict-dynamic'` is what keeps scripts out, and the independent check needs a node VoxSol's server doesn't control. **What the provider sees:** each visitor's IP address, the time, and the accounts the check reads (the user's wallet, the recipient and every account a transaction touches), so it can link a wallet to an IP address. The privacy notice should say so before the beta (a follow-up for Karan).

The smoke test expects the policy for the list in its own environment (PublicNode's when unset) and starts a local server with exactly that list, so `.env.local` can't change what it checks. Against a deployment with another list, run it with the same value: `NEXT_PUBLIC_SOLANA_RPC_URLS=<list> pnpm smoke https://voxsol.app`.

## Content-Security-Policy: violation reports

Once `SENTRY_DSN` is set, every page's policy ends in `report-uri /api/monitoring/csp; report-to csp`, and the response carries `Reporting-Endpoints: csp="/api/monitoring/csp"`. Without a DSN the policy has neither, exactly as before. The reports go to our own origin, so the policy names no Sentry host. Chrome sends only Reporting API batches (`application/reports+json`) when `report-to` is present; other browsers send `application/csp-report`. `apps/web/src/observability/server/csp-violation.ts` accepts both, keeps only CSP violations (at most 3 per request), and turns each into the legacy `csp-report` body that Sentry's security-endpoint docs describe. Only known fields pass: `original-policy` (it holds the page's nonce), the user agent and anything unknown are dropped, and `document-uri`, `referrer`, `blocked-uri` and `source-file` lose their query and fragment. So a Privy upgrade that needs a new origin shows up in Sentry instead of quietly breaking sign-in. The smoke test reads the served policy to tell whether reporting is on, then expects the exact policy, header, markup and route answers of that state; `pnpm smoke --reporting` checks the "on" state locally with a fake DSN and every outbound request refused.

## Error reporting

Errors go to Sentry, and only once `SENTRY_DSN` is set. Without it nothing changes: the browser never loads Sentry's SDK, nothing is sent, and the policy asks for no reports. The DSN is server-only and read per request, so CI builds without it. Only a Sentry cloud DSN (`https://<key>@o<n>.ingest[.<region>].sentry.io/<project>`) is accepted.

The SDK is `@sentry/core` on the server and `@sentry/browser` in a chunk of its own that loads after the page, not `@sentry/nextjs`: that one pulls a bundler, a CLI and OpenTelemetry into the build and puts its client on every first load.

**What the browser gets.** Only whether reporting is on: `data-error-reporting="on"` on `<html>`. Its SDK runs with a placeholder DSN (`https://00000000000000000000000000000000@sentry.voxsol.invalid/0`), which points nowhere and carries no key.

**What is sent.** Exceptions only:

- From the server: every error Next.js catches in Server Components, route handlers, server actions and `proxy.ts` (`apps/web/src/instrumentation.ts`), tagged with the route type, the route's file path (never the URL asked for) and React's digest. Each instance sends at most 30 an hour, and the same error from the same route once a minute, so an error on every request can't use up the quota. Problems our code expects, such as a provider outage, stay in the structured server log.
- From the browser: uncaught errors and unhandled promise rejections, and errors the error boundaries catch (`app/[locale]/error.tsx`, and `app/global-error.tsx` for the root layout, which shows a short message in English and Hindi with inline styles). A server error a boundary shows is not sent again.
- With each: the stack trace, the environment and commit (set by the server, whatever the browser says), and as breadcrumbs the page changes and fetches before the error, by URL without the query.

**What is not sent.** No user, IP address, cookies, headers (the Authorization header with the sign-in token included), request bodies, query strings, local variables, source lines or server name; Sentry's `dataCollection` options are all off (SDK 11 replaced `sendDefaultPii` with them), which also tells Sentry not to infer an IP address. No tracing, session replay, profiling, sessions, client reports or feedback widget. No clicks, typed text or console output. Before anything leaves, `apps/web/src/observability/scrub.ts` cuts each string to 4,096 characters (back to the last space or punctuation mark, so no partial token is left for the rules to miss), walks each object once, removes URL queries and fragments, and replaces anything shaped like a JWT, bearer token, Privy user ID, email address (an encoded `%40` included), UUID, 32 or more hex digits, Solana address or any other token of 32 or more characters, in every key and string of the event. Stack frames' file, module and function names get only the JWT, email and address rules, so long names stay readable and issues don't merge. The tunnel scrubs each event again.

**Through our own origin.** The browser sends its reports to `/api/monitoring/events`, without cookies. The tunnel accepts only envelopes that carry the placeholder DSN, forwards only their first `event` item and only if it is an error (attachments, feedback, transactions, check-ins, sessions and everything else are dropped), leaves out the SDK's internal metadata and the debug images, puts in the real DSN and the server's environment and release, and sends nothing of the visitor. Both monitoring routes charge the sender before reading the body: each client may send 10 at once, then 6 a minute, and gets 429 past that. Each server instance forwards at most 60 reports an hour in all, charged only for a report accepted for forwarding (one per CSP violation), so refused junk can't use up the hour for others. Clients are told apart by an HMAC of the address in `x-vercel-forwarded-for` (which Vercel sets and a client can't), an IPv6 address by its /64 network, under a key made when the instance starts; the address itself is neither stored nor logged. Bodies are read only up to their limit (200 KB, 64 KB) and for at most 10 seconds. The budgets live in each instance's memory; a shared store (Upstash) should make them global once it exists. Setting a rate limit on the DSN's client key in Sentry adds a cap the server can't lose.

**No source maps.** None are uploaded, and the site serves none. Browser stack traces therefore name minified functions in hashed chunks, with line and column numbers in minified code; server traces point into the bundles under `.next/server`. The error message, the route tags and the breadcrumbs still say where to look, but not which line. The follow-up: build source maps, upload them to Sentry with an auth token kept as a Vercel build secret, then delete them before deployment so the site still serves none.

## Known gaps in the Content-Security-Policy

`apps/web/src/proxy.ts` gives every page a fresh nonce Content-Security-Policy. It skips `/api`, `/_next/static`, `/_next/image` and `/_vercel` on purpose:

- API routes answer in JSON only. `apps/web/src/app/api/[[...rest]]/route.ts` answers every unknown `/api` path with a JSON 404, so none of them renders an HTML page.
- Running the proxy for build assets would add a call to every request for a script, style or image. A CSP header on a script response would also become the policy of any Worker started from that file, which could break Privy or Next.js.

So a request for a missing file under `/_next/static/`, or a missing path under `/_vercel/`, gets an HTML 404 page with no CSP (seen with `next start`). That page has no injection sink:

- Its body renders no text from the request.
- The path appears only inside the inline React Server Components data. Next.js writes that with `JSON.stringify` and then escapes `<`, `>`, `&`, U+2028 and U+2029. Before that, the URL parser has already turned `<`, `>` and `"` into `%3C`, `%3E` and `%22`.
- Tested on 3 Dec 2026 with `/_vercel/"><script>alert(1)</script>` and `/_next/static/'><svg/onload=alert(1)>`, sent both raw and percent-encoded: no tag reached the HTML.
- The fixed security headers from `next.config.ts` still apply, including `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff`.
