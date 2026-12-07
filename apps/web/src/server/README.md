# Server plumbing

Shared by every server feature. Server only: each file imports `server-only`.

## Writing a user route (`user-route.ts` and the files beside it)

Every route a signed-in user calls is written with the route kit, so each handler is a function of the stored user (from the verified access token), the parsed input, and its dependencies. The handler never reads the request.

```ts
// features/<feature>/server/<thing>-handler.ts
export function thingRoute(deps: ThingDeps): UserRoute {
  return writeRoute({
    name: 'thing.save', // fixed name in log lines and idempotency keys
    routePath: '/api/thing/route', // the route file, for error reports
    errors: THING_ERRORS, // the contract's table, which spreads KIT_ERRORS
    onboarding: 'required', // or 'not_required' (only first use itself)
    input: ThingRequest, // the contract's zod schema, or 'none' for no body
    screening: 'clear_only', // required: 'clear_only', 'refuse_listed' or 'none'
    idempotency: 'required', // required: 'required' or 'none'
    dbErrors: { contact_change_out_of_order: 'change_conflict' }, // DbErrors the contract names
    handle: async (call) => {
      const screened = await call.screen([call.input.recipient]);
      if (!screened.ok) return refuse(screened.error);
      return call.transaction(async (tx) => {
        // ... @voxsol/db calls with `tx` and `call.user.id`
        await call.audit(tx, { kind: 'intent', proposalId, data });
        return answerOk({ saved: true }, 201);
      });
    },
  });
}

// app/api/thing/[id]/route.ts
const route = thingRoute(LIVE_DEPS);
export function POST(request: Request, context: { params: Promise<unknown> }) {
  return route(request, { env: process.env }, context);
}
// and every other method: methodNotAllowed('POST'), so /api always answers JSON
```

`readRoute` takes `query` (a zod schema over the query string, each name at most once) instead of `input`, and no screening or idempotency. Both take `params` (a zod schema over the path's dynamic segments), `maxBodyBytes` (writes; 4 KiB by default) and `timeoutMs` (10 seconds by default).

**The checks, in this order.** An earlier refusal hides everything after it: a request without a valid token learns nothing else, and nothing is read or logged before the token and the budget pass, so a token holder can't flood the log with refused requests.

| #   | Check                                                                                                                                                                         | Refusal                                                    | Reads | Writes |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----- | ------ |
| 1   | The Privy access token (`authenticateRequest`, exactly as `/api/me`)                                                                                                          | 401 `unauthorized`; 503 `unavailable` if Privy's keys fail | yes   | yes    |
| 2   | The user's budget (`route-budget.ts`): reads 20 then 60 a minute, writes 5 then 10 a minute                                                                                   | 429 `rate_limited`, with `Retry-After`                     | yes   | yes    |
| 3   | `Origin` is this deployment's own (`route-origin.ts`, below)                                                                                                                  | 403 `forbidden_origin`                                     |       | yes    |
| 4   | `Content-Type: application/json` (unless `input: 'none'`)                                                                                                                     | 400 `invalid_request`                                      |       | yes    |
| 5   | The body: a stream, at most `maxBodyBytes`, within 10 seconds, strict UTF-8, JSON, the schema; none at all for `'none'`; a stream that breaks midway is refused, never thrown | 400 `invalid_request`                                      |       | yes    |
| 6   | The query (reads) and the path (both), each by its schema                                                                                                                     | 400 `invalid_request`                                      | yes   | yes    |
| 7   | `Idempotency-Key: <UUID>`, when the route requires it                                                                                                                         | 400 `invalid_request`                                      |       | yes    |
| 8   | A database (`getDb`)                                                                                                                                                          | 503 `not_configured`                                       | yes   | yes    |
| 9   | The user's row: `upsertUser` with the token's Privy ID                                                                                                                        | see failures                                               | yes   | yes    |
| 10  | First use, when the route needs it (`onboardingStateOf` on the stored row)                                                                                                    | 403 `onboarding_required`                                  | yes   | yes    |
| 11  | An earlier answer under the idempotency key: sent again with `Idempotent-Replayed: true`, or 422 `idempotency_key_reused` for another body                                    |                                                            |       | yes    |
| 12  | The handler                                                                                                                                                                   | its own contract codes                                     | yes   | yes    |

Every answer is JSON with `Cache-Control: no-store`. A refusal after step 2 is logged at info as `api.refused` with the route's name and the code (never the input). A refusal may carry figures beside its code for the client's words (`refuse('over_cap', { valueInr: '14400.00' })`): decimal strings the handler computed, sent beside `error` and never in its place, and never logged. A refusal worth retrying soon carries `Retry-After`: `unavailable`, `screening_unavailable`, and any code a contract answers with 502 (an upstream with no usable answer, such as the send routes' `chain_unavailable`). The kit's own codes and statuses live in `features/auth/api-errors.ts` (`KIT_ERRORS`, shared with the browser), and every route contract spreads them into its own table, so the two can't drift.

**What a handler gets** (`UserCall`, `route-call.ts`): `user` (the `users` row: `id` is our UUID, `privyUserId`, `walletAddress` once first use bound it), `input`, `params`, `db`, `now` (the server's clock; tests inject it), `log` (the error log), and:

- `signal`: aborts when the browser leaves or `timeoutMs` passes. Pass it to every upstream call (`fetch(url, { signal })`). If the handler then throws the abort, the kit answers 499 with no body (the browser left) or 503 `unavailable` and logs `api.timed_out` (time ran out). The kit never abandons a database transaction midway: it only stops waiting on upstream calls.
- `screen(addresses)`: screens with the stored sanctions list under the route's declared rule (`route-screening.ts`): `clear_only` (money: listed is `address_blocked` 422, cannot say is `screening_unavailable` 503), `refuse_listed` (first use and contacts: only listed is refused, and the route says why in its spec), or `none` (asking is a bug). It returns the verdict too, for the audit entry.
- `transaction(work)`: one transaction through `@voxsol/db`'s `transaction`. A refusal that `work` returns rolls it back. A failure at BEGIN or COMMIT is `unavailable` (503), never 500. On a route with `idempotency: 'required'`, a successful answer is stored under the key in the same transaction (`route-idempotency.ts`).
- `recordRefusal(work)`: a transaction of its own for what a refusal records (its audit entry). It commits, and never stands for the route's answer: nothing is stored under an idempotency key, so a retry is checked afresh.
- `audit(tx, entry)`: appends to the user's hash-chained audit log (`@voxsol/db` `appendAudit`) inside `tx`, then logs a secondary line `audit.<kind>` with our user ID and the sequence number. Account entries (`first_use`, `contact_change`) carry what the user signed and how screening answered; `@voxsol/db` refuses any other field.

**Idempotency keys** (`route-idempotency.ts`). A route declares `idempotency: 'required'`; the client sends a random UUID as `Idempotency-Key` and the same one with every retry of that request. The answer to a successful write is stored in `voxsol.idempotency_keys` (user, key, route, SHA-256 of the body, status, body) inside the write's own transaction, so after a COMMIT of unknown outcome a retry either finds the answer (sent again) or finds nothing (the write didn't happen, and runs). Two requests racing with one key: the second's insert fails, its transaction rolls back, and it sends the first one's answer. Refusals aren't stored. The kit checks an idempotent route keeps its word: a second stored answer, an answer other than the one stored, or an ok answer stored nowhere is a bug, answered `internal_error` and reported (`IdempotencyMisuse`). Keys are kept a day: the daily housekeeping job prunes them (`features/jobs`). First use and contacts declare `none`: a repeated statement is done again, and a change number is used once.

**Failures.** A `DbError` the route lists in `dbErrors` answers with the contract's code. Any other is logged as `api.db_failed` (its code and SQLSTATE) and answered `unavailable` (503, `Retry-After: 30`) for an outage or a timeout, `invalid_request` for input the database refused, and `internal_error` (500) for the rest. Anything else thrown is a bug: logged as `api.failed` by its class name, reported to Sentry (once `SENTRY_DSN` is set), and answered `internal_error`. No message reaches the client or the log.

**The site's origin** (`route-origin.ts`) comes from Vercel's own system variables, never from the request's `Host` or `X-Forwarded-Host`, which a caller writes: in production `https://` + `VERCEL_PROJECT_PRODUCTION_URL` (the shortest production custom domain: `voxsol.app`); in a preview `https://` + `VERCEL_BRANCH_URL` and `VERCEL_URL`; anywhere else the request's own origin, only on a loopback host. `SITE_ORIGIN` (server only, optional, `.env.example`) pins it: when set it must be exactly an origin, and on Vercel one of Vercel's own, or every write is refused and `api.site_origin_unusable` is logged. So adding a shorter domain later fails loudly instead of silently moving the origin. Every browser sends `Origin` on a POST, so a missing one is refused. A deployment that can name no origin refuses every write. Checked 7 Dec 2026 at https://vercel.com/docs/environment-variables/system-environment-variables.

**Signed messages** (`signed-message.ts`): `isRecentlySigned(signedAt, now())` (at most 5 minutes old, 2 minutes ahead) and `isSignedBy(message, signature, wallet)`, which rebuilds the bytes from the fields with `@voxsol/solana/message`.

**Tests** run a handler end to end against `@voxsol/db/testing` (the package's in-process Postgres), with a test-made Privy key that signs access and identity tokens (`testPrivy`), throwaway wallets that really sign (`test-wallet.ts`) and requests from the site's own loopback origin (`route-requests.ts`).

**Not built yet (follow-ups).**

- **Shared budgets.** The budgets are per server instance, in memory: a user spread over several instances gets several. Before a public rollout, keep the write budget (at least) in Upstash as the portfolio's is (`features/portfolio/server/shared-budget.ts`), with its own key prefix.
- **A separate budget for safety actions.** Stop AI and revoke a device must never wait behind a spent write budget: give them their own small budget (or none, beyond the token) so a user who hit their limit can still stop everything.

## The database (`db.ts`, `db-response.ts`)

```ts
import { getDb } from '@/server/db';
import { dbErrorLogFields, dbErrorResponse, notConfiguredResponse } from '@/server/db-response';

const access = getDb(); // reads process.env.DATABASE_URL, at request time
if (!access.ok) return notConfiguredResponse(); // 503 {"error":"not_configured"}
try {
  const user = await upsertUser(access.db, auth.userId); // any @voxsol/db function
} catch (error) {
  if (!(error instanceof DbError)) throw error;
  log('feature.db_failed', dbErrorLogFields(error)); // code and SQLSTATE only
  return dbErrorResponse(error);
}
```

- `getDb(env?)` gives `{ ok: true, db }` or `{ ok: false, reason }`, where `reason` is `url_missing`, `url_malformed` or `certificate_missing` (no CA committed in `packages/db/src/tls/supabase-ca.ts` yet, so nothing may connect). Log the reason; never the URL. The pool is created once per server instance, on the first call that finds a usable URL, and connects on its first query, so calling `getDb` costs nothing. Call it inside a request, never at module scope: nothing may touch the database at build time.
- `notConfiguredResponse()`: 503 `{"error":"not_configured"}`, no Retry-After.
- `dbErrorResponse(error)`: the status from `dbErrorStatus` (the mapping in `packages/db/README.md`, plus `contact_change_replayed` as 409). Conflicts and limits (409, 429) answer with their own code, so the client knows to reload or wait; 503 answers `unavailable` with `Retry-After: 30`; 400, 404 and 500 answer `bad_request`, `not_found` and `internal_error`, so no internal code reaches a client.
- Routes that use the database run on Node.js (the default), never the Edge runtime.

## Server logs kept 180 days (`app-log-sink.ts`)

`logServerInfo`, `logServerWarning` and `logServerError` (`@/observability/server-log`) write each line to the console and, once the database is configured, to `app_logs`. The write is scheduled with Next.js's `after`, which Vercel recommends on Next.js 15.1 and later in place of `waitUntil`: it runs once the response is sent, within the route's `maxDuration`, so the request neither waits for it nor fails with it. Every call that queues a line schedules a flush, and a flush writes whatever is queued in one statement (`writeAppLogs`), so a flush that never runs (a request killed at its time limit) only delays its lines to the next one. If the database refuses a batch for one bad line, each line is written on its own, so only that line is lost. Each instance writes at most 60 lines a minute (`app-log-budget.ts`) and holds at most 120 waiting, dropping the oldest, since the writes share its pool of 3 connections with requests; the console still gets every line, and the first line of the next minute is preceded by one `observability.app_log_dropped` line with the count. A failed write logs `observability.app_log_write_failed` to the console only. A value the table would refuse (an address-like run of 32 base58 characters, a token, text past 200 characters) is withheld or cut, so the rest of the line is kept. Nothing is written during `next build`, a log call outside a request (where `after` has nothing to wait for) logs `observability.app_log_skipped` to the console, and the sink never throws, since loggers run inside `catch` blocks.
