# Scheduled jobs

Three jobs keep VoxSol's safety data fresh. Each is a `GET` route under `/api/jobs/` that runs only for `Authorization: Bearer <CRON_SECRET>`, compared in constant time. Anyone else gets the same `401 {"error":"unauthorized"}`, whether or not a secret is set, and no job runs. Each answers JSON that is never cached, with a fixed summary of counts and fixed words (never an address, a name or text from upstream), may run for 300 seconds (the free plan's limit), and is safe to call twice in a row.

| Job                    | Route                         | Vercel cron (UTC)                      | What it changes                                                                                                                                                                                                                                                     |
| ---------------------- | ----------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sanctions list refresh | `/api/jobs/sanctions-refresh` | `0 2 * * *`, plus GitHub every 6 hours | Replaces the stored OFAC list when a download passes every check ([screening runbook](../screening/README.md)), and the memory of which warnings were last raised                                                                                                   |
| Token facts            | `/api/jobs/token-facts`       | `0 3 * * *`                            | Nothing: three `getAccountInfo` reads through Helius, compared with `features/token-policy/facts.ts`                                                                                                                                                                |
| Housekeeping           | `/api/jobs/housekeeping`      | `0 4 * * *`                            | Expires every user's pending proposals past their 10 minutes (at most 500 a run, each with its audit entry), deletes app logs past 180 days, idempotency keys past a day and the Claude connection's dead OAuth rows, and settles submitted sends and swaps (below) |

The schedules are in `apps/web/vercel.json`: Vercel reads `vercel.json` from the project's root directory, which is `apps/web`. On the free plan (Hobby) a cron runs at most once a day, at any minute of the hour it names, and only on the production deployment; a project may have 100. So the sanctions refresh has a second trigger: `.github/workflows/sanctions-refresh.yml` calls the same route every 6 hours (at 23 minutes past 00, 06, 12 and 18 UTC) and fails when the route does. GitHub runs schedules only on the default branch, so that starts when `v2` merges to `main`.

## Answers

- `200`: done; nothing for a person to do.
- `500` or `503` with `"error": "job_alert"`: an alert (below). `503` means the database was unreachable, so the next run may simply work.
- `503 {"error":"not_configured"}`: something the job needs isn't set up. The log line `jobs.not_configured` says what: `url_missing`, `url_malformed` or `certificate_missing` for the database (the two jobs that need it), `helius_key_missing` or `helius_key_malformed` for token facts.
- `401`: no secret, a wrong one, or `CRON_SECRET` isn't set (or is shorter than 32 characters) in this deployment. The server logs `jobs.cron_secret_unusable` at most every 10 minutes when it is unset or malformed.

## What an alert means, and what to do

An alert is three things: a log line at error level (`jobs.sanctions_refresh`, `jobs.token_facts` or `jobs.housekeeping`), a `JobAlert` sent to the server's error reporter, and a non-2xx answer, so the scheduler shows the run as failed.

**Today no alert reaches a person.** Production has no `SENTRY_DSN`, so the reporter sends nothing. Vercel's cron jobs notify nobody of a failed run; its docs point to the logs, which the free plan keeps for an hour. GitHub's email about a failed scheduled workflow needs the workflow to run from `main`, which it doesn't yet. And `app_logs` keeps nothing until the database certificate is committed. Until then a failed run shows only in Vercel's dashboard (Observability, Schedules, Cron Jobs, View Logs), for someone who looks. What switches alerts on, in order:

1. Commit the database certificate and set `DATABASE_URL` (`packages/db/README.md`): the jobs that need the database run, and every alert line is kept 180 days.
2. Set `CRON_SECRET` in Vercel and the two repository secrets: the jobs run at all.
3. Create the Sentry project, set `SENTRY_DSN` once a daily cap on events exists (PROGRESS.md), and add an alert rule that emails on every new or returning `JobAlert` issue.
4. Merge `v2` to `main`: the 6-hourly workflow runs, and GitHub emails the person who last changed its schedule about each failed run.
5. Add a missed-run monitor (such as Sentry's cron monitors) that expects each job to check in, since a cron that never fires raises no alert at all.

| Job               | Alerts when                                                                                                                                                                                                                                                                                                                                                          | What the owner does                                                                                                                                                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sanctions refresh | Every run that kept the last good list (`kept_last_good`, with its `problem`): each one means the list wasn't refreshed while its 72 hours run out                                                                                                                                                                                                                   | Follow the [screening runbook](../screening/README.md) for the `problem`, then force a refresh                                                                                                                                                                                       |
|                   | A new list (`updated`) with any warning, every time; the same list again (`unchanged`) with warnings, when they differ from the last ones raised about it (another mint is another warning), then once a week while they stand                                                                                                                                       | The runbook's warnings table; `keys_removed` carries only a count (`keysRemoved`)                                                                                                                                                                                                    |
| Token facts       | A mint's recorded authority, program or other fact differs (`changed`, as `USDC:freezeAuthority`), or a mint can't be read (`unreadable`)                                                                                                                                                                                                                            | A change: pause trading in that token, check the issuer's notice, and update `facts.ts` and the warnings users hear in a reviewed change. Unreadable (`readFailures` says how, such as `timeout`): Helius was down or rate limited; if it repeats, check the key and Helius's status |
| Housekeeping      | Expiring proposals, pruning logs, pruning idempotency keys, pruning OAuth rows, or settling sends or swaps failed (`expireFailure`, `pruneFailure`, `pruneKeysFailure`, `pruneOAuthFailure`, `settleFailure`, `settleSwapsFailure`; the summary counts `expiredProposals`, `prunedLogs`, `prunedIdempotencyKeys`, `prunedOAuthRows`, `settledSends`, `settledSwaps`) | `db_unavailable` or `db_timeout`: check Supabase. Anything else (`db_permission_denied`, say): a grant or a migration is missing; compare the database with `packages/db/migrations`                                                                                                 |

Any job can also alert with `"outcome": "failed"` when it threw: the log line's `failure` names the error's class and fixed code, never its message.

The warnings memory lives on the sanctions list's own row (migration `0009_job_state.sql`), judged by the database's clock, and is written in the same transaction as the list (`recordSanctionsList` in `@voxsol/db`): both land or neither, and it starts afresh whenever the list's content changes. Each warning carries what it is about (`listed_mint:USDC+USDT`, `keys_removed:<count>:<list fingerprint>`), never an address. A refresh that finds a newer list already stored (two runs at once, or one delivered twice) stores nothing and answers 200 with `status: superseded`.

## Settling sends nobody is following

A user may close the app right after approving a send. The send routes settle a user's own submitted sends whenever the app asks (`GET /api/sends` and `GET /api/sends/{id}`); the housekeeping run settles the rest (`server/settle-sends.ts`): every user's submitted sends, the longest waiting first, at most 25 a run, none started past two minutes of the run. Each is settled by the status route's own rule (`features/send/server/status.ts`): final or failed only once the server's RPC proves it, with its ledger and audit entries in one transaction under the proposal's lock, so a send settled twice is written once. A send the RPC can't read is left for the next run and counted in one `jobs.settle_unreadable` line; that is not an alert. Without a usable `HELIUS_API_KEY` nothing is settled, and `send.helius_key_unusable` is logged.

Swaps are settled the same way in their own step (`server/settle-swaps.ts`, the swap status rule in `features/swap/server/status.ts`, which also searches the wallet's own transactions for a swap whose fee someone else paid), at most 25 a run; one the RPC can't read is counted in `jobs.settle_swaps_unreadable`.

## Setting it up

- Vercel, production only, as a sensitive variable on stdin: `CRON_SECRET` (`openssl rand -hex 32`; 32 to 256 characters, no spaces). It takes effect at the next deployment. `DATABASE_URL` as `packages/db/README.md` describes; token facts needs only `HELIUS_API_KEY`, which is already set.
- GitHub repository secrets for the workflow: `VOXSOL_SITE_URL` (`https://voxsol.app`) and `VOXSOL_CRON_SECRET` (the same value as `CRON_SECRET`).
- With the housekeeping job pruning app logs daily, the `pg_cron` schedule in `packages/db/README.md` (step 8) is a backup, not a requirement.

## Forcing a run

The sanctions refresh: run the workflow by hand from the repository's Actions tab ("Run workflow"). It prints the HTTP status only, since the repository's Actions logs are public; the details are in Vercel's log line. Don't call a job route with `curl` from a laptop: the secret would sit in the shell history and the process list.

## Later

Vercel's Schedules (in beta on 7 Dec 2026) replace these Cron Jobs and let the free plan run every 15 minutes; once out of beta, the 6-hourly sanctions refresh can move there and the workflow can go.
