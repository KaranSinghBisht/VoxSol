# @voxsol/db

VoxSol's Postgres layer: plain SQL migrations, and typed, user-scoped queries for users, invite codes, signed contacts, proposals (the approvals inbox), the ledger, the hash-chained audit log and our own app logs. Server only: `src/index.ts` imports `server-only`, so Next.js fails the build if a client component imports it, and `package.json` exports nothing else. Both were checked with a throwaway build of `apps/web` on 7 Dec: a client component importing the package failed the build on `server-only`, and a route handler importing it built with Turbopack and answered under `next start`.

It is not wired into `apps/web` yet, and no database exists yet. Everything is tested against a real Postgres running inside Vitest.

## Decisions (checked 7 Dec 2026)

### Driver: postgres.js 4.2.0, through Supabase's shared pooler in transaction mode

Vercel functions can't reach Supabase's direct connection: Vercel has no outbound IPv6, the direct connection is IPv6 unless you buy the IPv4 add-on, and the dedicated PgBouncer pooler is IPv6 too ([Supabase on IPv4 and IPv6](https://supabase.com/docs/guides/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP)). The shared pooler (Supavisor) is IPv4 on every plan, and Supabase recommends its transaction mode (port 6543) for serverless functions, because they open many short-lived connections ([Connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)).

Transaction mode hands the server connection to another client after every transaction, so nothing may outlive one:

- **No named prepared statements.** postgres.js prepares statements by default; `prepare: false` turns that off ([postgres.js README](https://github.com/porsager/postgres#prepared-statements)). Parameters are still sent separately from the SQL text.
- **No pipelining.** postgres.js pipelines up to 100 queries per connection by default; Supabase warns this can hang queries or mix up their answers in transaction mode, and postgres.js recommends `max_pipeline: 1` for Supavisor. Set.
- **No session state:** no `SET` outside a transaction, no session advisory locks, no `LISTEN`. Every lock here is `pg_advisory_xact_lock`, released at commit, and every table name is schema-qualified, so nothing depends on `search_path`.

These three live in `POOLER_SAFE_OPTIONS` (`src/client.ts`), which the app, the migration command and the tests all use.

**Pool size per function instance: 3**, idle connections closed after 5 seconds, each replaced after 5 minutes, and a query that waits 10 seconds for a connection gives up. Supabase's example uses 1; Vercel says not to use 1 on Fluid compute, where one instance serves several requests at once and a single connection queues them all, and to close idle connections quickly ([Vercel](https://vercel.com/kb/guide/connection-pooling-with-functions)). Supabase's Micro compute (the Pro plan's) accepts 200 pooler clients ([limits](https://supabase.com/docs/guides/platform/compute-and-disk)), so 3 per instance leaves room for about 60 instances. Server-side limits for the app role are set in the first migration: `statement_timeout` 5 s, `lock_timeout` 3 s, `idle_in_transaction_session_timeout` 10 s.

**TLS.** `ssl: 'require'`: encrypted, and refused without TLS, but the certificate is not verified. Supabase publishes a root certificate for that ([SSL](https://supabase.com/docs/guides/database/connecting-to-postgres)); `createDb(url, { caCertificate })` verifies the server against it. Wiring it in needs one more (public, not secret) variable, so it is left to the step that wires the app.

**Why postgres.js and not node-postgres (`pg`).** postgres.js has no dependencies (`pg` brings about ten packages), and its tagged templates make every query parameterized by construction: `` db`select ... where id = ${id}` `` sends `id` as `$1`, never as text in the SQL. The only way to run SQL text is `sql.unsafe`, and a test fails if anything but the migration runner uses it. One thing `pg` has that postgres.js lacks: Vercel's `attachDatabasePool` names `pg` among the pools it supports, not postgres.js. It exists because idle timeouts don't run while a Fluid instance is suspended. The short idle timeout and small pool keep that cost low; see "For the next builder".

### Query layer: plain SQL files and typed functions, no query builder

Migrations are numbered `.sql` files a reviewer reads as they are. Queries are tagged templates next to the function that runs them. Every input is checked with zod at the function's door, every row is checked with zod on the way out, and nothing else is a dependency.

### Test database: PGlite 0.6.1 and pglite-socket 0.3.1

[PGlite](https://pglite.dev) is Postgres compiled to WebAssembly (it reports PostgreSQL 19); [pglite-socket](https://pglite.dev/docs/pglite-socket) serves it over the Postgres wire protocol. The tests connect with postgres.js and the production options over a Unix socket in a temporary folder: the real SQL, the real driver and its type parsing, no Docker, no network, no port. Neither package has dependencies or an install script. pglite-socket lists seven PGlite extensions as required peers that only its command-line server uses; `pnpm-workspace.yaml` marks them optional so they aren't installed.

One property shapes the tests: PGlite is a single database session, and the socket server runs one transaction at a time across all connections. So once migrated the session runs as `voxsol_app` for every connection, owner work goes through `asOwner` (a role switch for one transaction), and "racing" requests really queue. The race tests therefore prove the outcome (one unbroken chain, one winner of the last invite use) and, separately, that the database refuses a row computed against a stale chain head; they can't make two transactions interleave.

## Schema

Everything lives in the schema `voxsol`. Amounts are whole base units in `numeric(20,0)` (every u64 fits) and travel as decimal strings; nothing goes through a JavaScript number.

- **`users`**: one row per Privy user (`did:privy:...`), with our own UUID as the key every other table uses. It holds the embedded wallet the server has verified (set once; a trigger refuses a change), language and currency (null until chosen), when the user confirmed being 18 or older, which versions of the Terms and the privacy notice they accepted and when, and created and last-seen times. **Never** anything from the Google profile (name, email, picture), and never a token.
- **`invites`** and **`invite_redemptions`**: beta codes, stored only as SHA-256 of the normalized code. Codes carry 100 random bits, so the hash can't be guessed back. Each has a note saying who it was made for, a use limit and count, and an expiry; a user redeems at most one code. **Never** the code itself; the note is a first name or a group, not an email address or a phone number.
- **`contacts`**: the user's signed address book: name, address, the exact message the wallet signed, the signature and when. Names are unique among a user's live contacts, compared in `@voxsol/intents`' normal form (NFKC, trimmed) and also ignoring case and repeated spaces, because names are spoken. The signed message must contain both the name and the address, or the signature would not bind them. Removing a contact sets `removed_at`; the row stays. **Never** a contact the user did not sign, and nothing from the user's phone book.
- **`proposals`**: the approvals inbox. Where it came from (app, voice, chat, MCP), the typed intent, the preview exactly as shown and as spoken and its language, the approved bounds (exact input, minimum output for a swap, a contact for a send whose address is copied from that contact, the most the fees may be), the unsigned transaction or what rebuilds it, and a status. It expires 10 minutes after creation. **The database** allows only pending to approved to submitted to finalized or failed, approved to failed (the browser check refused, or signing never happened), and pending to expired or cancelled; refuses approval after the 10 minutes; caps each user at 3 pending and 10 created in any hour; and lets the app change only the status columns, never what the user saw or approved. **Never** a signed transaction, a key or a transcript.
- **`ledger_entries`** and **`ledger_movements`**: swaps, sends and receives. The transaction signature is unique per user, so a retried write records once (it is not unique across users: one user's send is another's receive). Each movement is a mint, a direction and an amount, with the USD price per token and the value in the user's currency at the time; the entry keeps the currency and the rate used, the fee, the status (submitted to finalized or failed, enforced) and the slot it finalized in, and links to the user's own proposal. **Never** a balance read from somewhere else presented as a movement, and never a float.
- **`audit_log`**: the hash-chained record of each proposal's intent, simulation, approval, signature, outcome and the SHA-256 of its transcript (so the transcript itself can be deleted). Rows can't be updated or deleted. **Never** a transcript, audio, a token, a key or a secret: each kind has a strict schema with no free-form field.
- **`app_logs`**: our own structured server logs, kept 180 days (Vercel's free plan keeps an hour). An event name and up to 16 fixed fields of short text, numbers, booleans or null. **Never** a token, a secret, a response body, an error message, an address, a signature, or anything that identifies a person; text holding 32 or more base58 characters or a JWT is refused. The app may insert but not read or delete; `voxsol.prune_app_logs()` deletes what is past 180 days.
- **`schema_migrations`**: which migration files have run, with their SHA-256.

### Who can reach what

1. The Data API exposes only `public` unless another schema is added under "Exposed schemas" ([Supabase](https://supabase.com/docs/guides/api/using-custom-schemas)). Never add `voxsol`.
2. `anon`, `authenticated` and `service_role` get no `USAGE` on the schema and no privilege on anything in it; every migration ends by revoking them again (`voxsol.revoke_api_roles()`).
3. Every table has row level security on and no policies, so a role that is neither the owner nor `BYPASSRLS` reads nothing even if a grant leaks (tested).
4. The deployed app logs in as **`voxsol_app`**, not as `postgres`. It is created `NOLOGIN` by the first migration, with `BYPASSRLS` (the tables have no policies), and it can do only what each table grants: no `DELETE` or `TRUNCATE` anywhere, no `UPDATE` on the audit log, and on other tables only the columns that may change. On Supabase the `postgres` role is not a superuser but has `CREATEROLE` and `BYPASSRLS`, which is all the migrations need ([roles](https://supabase.com/docs/guides/database/postgres/roles), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)).

Every exported function that touches a user's rows takes the user's ID second and puts it in its `WHERE`; there is no function that lists another user's rows, and tests prove one user can't read or change another's contacts, proposals, ledger or audit chain. Errors are `DbError` with a fixed `code` and, at most, the five-character SQLSTATE: no SQL text, no values, no `detail`.

### The audit chain

- **One chain per user.** A single chain would serialize every append in the app behind one lock, and erasing one person's data (a right under India's DPDP Act) would break everyone's chain after it. Per user, appends for different users never wait on each other, a user's chain can be shown to that user, and erasing a user removes one whole chain.
- **What is hashed.** SHA-256 of the canonical JSON (RFC 8785, the JSON Canonicalization Scheme) of `{"at", "data", "kind", "prev", "proposal", "seq", "user", "v": 1}`: the time as ISO 8601 UTC with milliseconds, the entry's data, its kind, the previous row's hash in hex (32 zero bytes for the first row), the proposal's UUID or null, the sequence number as a decimal string, and the user's UUID. The user's ID is inside, so a row can't be moved to another chain. Values are strings, integers, booleans and null only, so jsonb round-trips them exactly. `src/audit/audit-hash.ts` has the definition, and a test pins one message byte for byte, so anyone can check a dump without this code.
- **Racing appends.** `appendAudit` takes a per-user transaction lock, reads the head, hashes and inserts. A trigger takes the same lock and refuses any row that is not the head's successor (next sequence number, the head's hash), and `(user_id, seq)` is the primary key. Two requests for one user queue; a row computed against a stale head is refused (`audit_chain_conflict`), never forked. Call it inside the transaction that makes the change it records.
- **Immutability.** The app role has no `UPDATE`, `DELETE` or `TRUNCATE` on the table, and triggers refuse all three for every role, the owner included. Only an owner who first switches the triggers off can change rows, and verification then finds it.
- **Verification.** `verifyAuditChain(db, userId)` walks the chain from the first row, 500 rows at a time, recomputes every hash and reports the first break: `sequence` (a missing row), `link`, `data` or `hash`.
- **What it can't catch on its own:** someone with the owner's password deleting the newest rows of a chain. Publishing each chain's head somewhere we don't control (for example, a daily hash of all heads in the public repository, or in a Solana memo) would close that; not built.
- **Erasure.** As the owner, in one transaction: disable the triggers `audit_log_never_change` and `ledger_movements_never_change`; delete the user's rows from `audit_log`, `ledger_movements`, `ledger_entries`, `proposals`, `contacts`, `invite_redemptions` and `users`, in that order; enable the triggers again.

## Set up Supabase (Karan)

1. Create the project in the VoxSol organization (where the USD 300 of credits are), region **South Asia (Mumbai), ap-south-1**, next to the functions in `bom1`. Generate a strong database password and keep it in your password manager.
2. In the Data API settings, check that "Exposed schemas" doesn't list `voxsol`. In the database settings, turn on SSL enforcement, which refuses connections without TLS.
3. In the **Connect** dialog, copy two connection strings (copy the host; its `aws-N` index varies):
   - **Session pooler, port 5432**, user `postgres.<project-ref>`: for migrations from your laptop.
   - **Transaction pooler, port 6543**: for the app, with the user changed to `voxsol_app.<project-ref>` (Supabase's form for a custom role through the shared pooler).
4. Run the migrations (below). They create the role `voxsol_app` without a password.
5. Give it one, from `psql` with the session pooler string, so the password is hashed on your machine and never sent or stored as text: `\password voxsol_app`, then `alter role voxsol_app login;`. Use a long random password; percent-encode `@ : / ? # &` and spaces in the URL.
6. Put the transaction pooler string with `voxsol_app` and its password into Vercel as `DATABASE_URL`, production only, as a sensitive variable, on stdin: `vercel env add DATABASE_URL production --sensitive`. Never the `postgres` password: the app has no use for it.
7. App log pruning, once: enable `pg_cron` under Database > Extensions, then `select cron.schedule('voxsol-prune-app-logs', '17 3 * * *', 'select voxsol.prune_app_logs()');`.

## Run migrations

```sh
read -rs DATABASE_URL && export DATABASE_URL   # paste the session pooler string; nothing echoes
pnpm --filter @voxsol/db migrate
unset DATABASE_URL
```

It refuses to run without `DATABASE_URL` and never prints it. It takes an advisory lock, applies every pending file in order in one transaction (all or nothing), and refuses a database where an applied file has since changed or that has a migration the repository doesn't. A second run prints `Applied: none.` Never edit a migration that has run anywhere; add the next number.

## What a restore test must check

The launch checklist asks for "a tested database restore". Supabase's Pro plan keeps 7 daily backups ([backups](https://supabase.com/docs/guides/platform/backups)); restoring replaces the project's data and takes it offline, so test on a copy (Database > Backups, restore to a new project, or `supabase db dump` into a scratch project). Then check:

1. `select name, checksum from voxsol.schema_migrations order by version` matches the files in the repository, and `pnpm --filter @voxsol/db migrate` against the copy says `Applied: none.`
2. Row counts per table match the source at the backup's time, roughly.
3. `verifyAuditChain` reports `ok: true` for every user (loop over `select id from voxsol.users`), and the chain heads match the source's.
4. Daily backups don't keep custom role passwords: set `voxsol_app`'s again, then log in with the transaction pooler string and run one read and one write as the app (for example, `upsertUser` with a test ID).
5. The security tests' facts hold on the copy: `has_schema_privilege('anon', 'voxsol', 'usage')` is false, every table has `relrowsecurity` true and no rows in `pg_policy`, and `voxsol` is not in the exposed schemas.
6. A `DELETE` on `voxsol.audit_log` fails, as the app and as `postgres`.
7. Write down how long the restore took and the newest row's time (how much would be lost).

## For the next builder: calling this from a route

```ts
import 'server-only';
import { createDb, upsertUser, listPendingProposals, DbError } from '@voxsol/db';

// Module scope: one pool per function instance, reused across requests.
const db = createDb(process.env.DATABASE_URL);
```

- Add `"@voxsol/db": "workspace:*"` to `apps/web/package.json`. Routes that use it must run on Node (the default), not the Edge runtime: postgres.js needs TCP sockets. Turbopack bundled it without `serverExternalPackages` in the probe build.
- `createDb` throws `DbError('config_invalid')` on a missing or malformed URL; create it lazily (a small `getDb()`) if routes must still answer when `DATABASE_URL` is unset, as the portfolio does without its keys.
- Take the user from the verified access token only: `upsertUser(db, auth.userId, new Date())` gives our `user.id`, which every other function takes. Then fill the wallet with `setUserWallet` once the server has checked it against Privy, and stop reading the address from the query string (the privacy follow-up in `PROGRESS.md`).
- Group related writes in one transaction and pass the `tx` on, never `db`, inside it: `await db.begin(async (tx) => { const p = await createProposal(tx, user.id, input, now); await appendAudit(tx, user.id, { kind: 'intent', proposalId: p.id, data }, now); })`. With a pool of 3, calling `db` from inside a transaction can wait on itself.
- Every function takes `now`; pass `new Date()` in routes and fixed dates in tests.
- Map `DbError.code` to HTTP: `invalid_input` 400, `*_not_found` 404, `contact_name_taken`, `invite_*`, `invalid_transition`, `proposal_expired`, `audit_chain_conflict` 409, `proposal_limit_*` 429, `unavailable` and `timeout` 503, the rest 500. Log with `describeError` (class name and `code`), never the message.
- `recordLedgerEntry` trusts its caller about which transactions belong to the user: check on chain that the signature involves the user's verified wallet before recording it.
- `createInvite` is for an operator's script, not a request. A small CLI like `scripts/migrate.ts` would do; not built.
- Fluid compute: postgres.js isn't on `attachDatabasePool`'s list. If idle connections from suspended instances ever crowd the pooler (Supabase's dashboard shows client connections), switch the driver to `pg` with `attachDatabasePool`, or close the pool in `after()`.

## Tests

`pnpm --filter @voxsol/db test` runs every function against PGlite as `voxsol_app`: the status transitions and limits, a tampered chain, racing appends and a stale head, cross-user isolation, the grants and row level security, and the migration runner applied twice, partly, after an edit and from two runners at once. No network, no keys, fixed clocks.
