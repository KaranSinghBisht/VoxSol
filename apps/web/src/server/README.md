# Server plumbing

Shared by every server feature. Server only: each file imports `server-only`.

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
