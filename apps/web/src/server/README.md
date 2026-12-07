# Server plumbing

Shared by every server feature. Server only: each file imports `server-only`.

## Writing a user route (`user-route.ts` and the files beside it)

Every route a signed-in user calls is written with the route kit, so each handler is a function of three things only: the stored user (from the verified access token), the parsed input, and its dependencies. The handler never reads the request.

```ts
// features/<feature>/server/<thing>-handler.ts
export function thingRoute(deps: ThingDeps): UserRoute {
  return writeRoute({
    name: 'thing.save', // fixed name in log lines
    routePath: '/api/thing/route', // the route file, for error reports
    errors: THING_ERRORS, // the contract's codes and statuses
    onboarding: 'required', // or 'not_required' (only first use itself)
    input: ThingRequest, // the contract's zod schema
    dbErrors: { contact_change_out_of_order: 'change_conflict' }, // DbErrors the contract names
    handle: async ({ user, input, db, now, audit, log }) => {
      if (input.wallet !== user.walletAddress) return refuse('wrong_wallet');
      // ... @voxsol/db calls with `db` and `user.id`
      audit({ event: 'thing_saved', fields: { change: 3 } });
      return answerOk({ saved: true }, 201);
    },
  });
}

// app/api/thing/route.ts
const route = thingRoute({ screen: screenWithStoredList });
export function POST(request: Request): Promise<Response> {
  return route(request, { env: process.env });
}
// and every other method: methodNotAllowed('POST'), so /api always answers JSON
```

`readRoute` is the same without `input`, for GET.

**The checks, in this order.** An earlier refusal hides everything after it: a request without a valid token learns nothing else, not even whether its origin or body would pass.

| #   | Check                                                                                               | Refusal                                                    | Reads and writes |
| --- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------- |
| 1   | The Privy access token (`authenticateRequest`, exactly as `/api/me`)                                | 401 `unauthorized`; 503 `unavailable` if Privy's keys fail | both             |
| 2   | `Origin` is this deployment's own (`route-origin.ts`, below)                                        | 403 `forbidden_origin`                                     | writes           |
| 3   | `Content-Type: application/json`                                                                    | 400 `invalid_request`                                      | writes           |
| 4   | The user's request budget (`route-budget.ts`): reads 20 then 60 a minute, writes 5 then 10 a minute | 429 `rate_limited`, with `Retry-After`                     | both             |
| 5   | The body: read as a stream, at most 4 KiB, within 10 seconds, strict UTF-8, JSON, the zod schema    | 400 `invalid_request`                                      | writes           |
| 6   | A database (`getDb`)                                                                                | 503 `not_configured`                                       | both             |
| 7   | The user's row: `upsertUser` with the token's Privy ID                                              | see failures below                                         | both             |
| 8   | First use, when the route says `onboarding: 'required'` (`onboardingStateOf` on the stored row)     | 403 `onboarding_required`                                  | both             |
| 9   | The handler                                                                                         | its own contract codes                                     | both             |

Every answer is JSON with `Cache-Control: no-store`. A refusal after step 1 is logged at info as `api.refused` with the route's name and the code (never the input), so the owner can see why a save failed.

**Failures.** A `DbError` the route lists in `dbErrors` answers with the contract's code. Any other is logged as `api.db_failed` (its code and SQLSTATE) and answered `unavailable` (503, `Retry-After: 30`) for an outage or a timeout, `invalid_request` for input the database refused, and `internal_error` (500) for the rest. Anything else thrown is a bug: logged as `api.failed` by its class name, reported to Sentry (once `SENTRY_DSN` is set), and answered `internal_error`. No message reaches the client or the log.

**The site's origin.** It comes from Vercel's own system variables, never from the request's `Host` or `X-Forwarded-Host`, which a caller writes: in production `https://` + `VERCEL_PROJECT_PRODUCTION_URL` (the shortest production custom domain: `voxsol.app`); in a preview `https://` + `VERCEL_BRANCH_URL` and `VERCEL_URL`; anywhere else (`next dev`, `next start`, `vercel dev`) the request's own origin, only when its host is `localhost`, `127.0.0.1` or `[::1]`. Every browser sends `Origin` on a POST, same-origin included, so a missing one is refused. If "Automatically expose System Environment Variables" is ever switched off in the Vercel project, every write answers 403 `forbidden_origin`: it fails closed. Checked 7 Dec 2026 at https://vercel.com/docs/environment-variables/system-environment-variables.

**What a handler gets** (`UserCall`): `user` (the `users` row: `id` is our UUID, `privyUserId`, `walletAddress` once first use bound it), `input`, `db`, `now` (the server's clock; tests inject it), `log` (the error log), and `audit(fact)`.

**Audit facts** (`audit-trail.ts`) go through `audit({ event, fields })` only: a fixed event name and short fixed fields (versions, times, numbers, a screening outcome), never an address, a signature, a contact's name or a token. Today a fact is an info line `audit.<event>` with our user ID, kept 180 days in `app_logs` like every server log line. The hash-chained `audit_log` of `@voxsol/db` takes only a proposal's kinds today; when it gains account kinds, `appLogAudit` moves there and no handler changes. Until then a fact is as durable as a log line (60 lines a minute per instance reach the database), not a chained record.

**Signed messages** (`signed-message.ts`): `isRecentlySigned(signedAt, now())` (at most 5 minutes old, 2 minutes ahead) and `isSignedBy(message, signature, wallet)`, which rebuilds the bytes from the fields with `@voxsol/solana/message`. **Screening** (`route-screening.ts`): `screenWithStoredList`, and `screeningAuditFields(verdict)` for an audit fact.

**Tests** run a handler end to end against `@voxsol/db`'s own in-process Postgres (`test/support/test-database.ts`), with a test-made Privy key (`testPrivy`), throwaway wallets that really sign (`test-wallet.ts`) and requests from the site's own loopback origin (`route-requests.ts`).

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
