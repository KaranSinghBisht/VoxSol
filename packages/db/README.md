# @voxsol/db

VoxSol's Postgres layer: plain SQL migrations, and typed, user-scoped queries for users, invite codes, signed contacts, proposals (the approvals inbox), the ledger, the hash-chained audit log, our own app logs and the sanctions screening list. Server only: `src/index.ts` imports `server-only`, so Next.js fails the build if a client component imports it. `package.json` exports that and `@voxsol/db/testing` (the in-process test database below, for other packages' tests; its imports are this package's development dependencies, which no deployment installs). Both were checked with a throwaway build of `apps/web` on 7 Dec: a client component importing the package failed the build on `server-only`, and a route handler importing it built with Turbopack and answered under `next start`.

`apps/web` reaches it through `src/server/db.ts` (one pool per server instance, and "not configured" until the URL and the certificate exist): its server logs, the sanctions screening store and the scheduled jobs use it. No database exists yet. The unit tests run against a real Postgres inside Vitest; the race tests run against Postgres 16 in CI.

## Decisions (checked 7 Dec 2026)

### Driver: postgres.js 4.2.0, through Supabase's shared pooler in transaction mode

Vercel functions can't reach Supabase's direct connection: Vercel has no outbound IPv6, the direct connection is IPv6 unless you buy the IPv4 add-on, and the dedicated PgBouncer pooler is IPv6 too ([Supabase on IPv4 and IPv6](https://supabase.com/docs/guides/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP)). The shared pooler (Supavisor) is IPv4 on every plan, and Supabase recommends its transaction mode (port 6543) for serverless functions ([Connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)).

Transaction mode hands the server connection to another client after every transaction, so nothing may outlive one:

- **No named prepared statements.** postgres.js prepares statements by default; `prepare: false` turns that off ([postgres.js README](https://github.com/porsager/postgres#prepared-statements)). Parameters are still sent separately from the SQL text.
- **No pipelining.** postgres.js pipelines up to 100 queries per connection by default; Supabase warns this can hang queries or mix up their answers in transaction mode, and postgres.js recommends `max_pipeline: 1` for Supavisor. Set.
- **No session state:** no `SET` outside a transaction, no session advisory locks, no `LISTEN`. Every lock here is `pg_advisory_xact_lock`, released at commit, and every table name is schema-qualified.

These three live in `POOLER_SAFE_OPTIONS` (`src/client.ts`), which the app, the migration command and the tests all use.

**Pool size per function instance: 3**, idle connections closed after 5 seconds, each replaced after 5 minutes, and a query that waits 10 seconds for a connection gives up. Supabase's example uses 1; Vercel says not to use 1 on Fluid compute, where one instance serves several requests at once, and to close idle connections quickly ([Vercel](https://vercel.com/kb/guide/connection-pooling-with-functions)). Supabase's Micro compute (the Pro plan's) accepts 200 pooler clients ([limits](https://supabase.com/docs/guides/platform/compute-and-disk)). The app role's own server-side limits are set in the first migration: `statement_timeout` 5 s, `lock_timeout` 3 s, `idle_in_transaction_session_timeout` 10 s.

**Why postgres.js and not node-postgres (`pg`).** postgres.js has no dependencies (`pg` brings about ten packages), and its tagged templates make every query parameterized by construction. The only way to run SQL text is `sql.unsafe`, and a test fails if anything but the migration runner uses it. One thing `pg` has that postgres.js lacks: Vercel's `attachDatabasePool` names `pg` among the pools it supports, not postgres.js. It exists because idle timeouts don't run while a Fluid instance is suspended; the short idle timeout and small pool keep that cost low.

### TLS: the server's certificate is always verified

Every connection, the app's and the migration command's (which carries the owner's login), passes `{ ca, rejectUnauthorized: true, servername, checkServerIdentity }`: the server's certificate must chain to the CA in `src/tls/supabase-ca.ts` and name the host dialled. A server offering no TLS, a certificate from another authority, or one for another name all fail with `tls_unverified`; `test/tls.test.ts` proves each against a local TLS front with certificates made by `openssl`. A connection string with a query string (`sslmode`, `sslrootcert`) is refused, since postgres.js would let those weaken the check.

What Supabase documents ([SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)): download "the Supabase CA certificate for your database" from the project's Database Settings (SSL Configuration); the example file is `prod-ca-2021.crt`, and the documented `verify-full` example connects to the pooler host on port 6543 with it. **Unconfirmed:** there is no public URL for the certificate, the docs don't say whether it is the same for every project, and nothing I could find states which CA signs the pooler hosts (one unofficial source says some projects moved to a public chain). So no certificate is committed yet: `SUPABASE_ROOT_CA` is null, and `createDb` and the migrate command refuse to connect (`tls_ca_missing`) until it is filled in from the real project. The first real connection then either verifies or fails loudly with `tls_unverified`; it never silently trusts.

### The database's clock decides

Every time in these tables comes from `voxsol.clock()`, never from a caller: when a proposal expires, whether an approval came in time, the hourly limit, invite expiry, app log retention, the audit chain's times, and every time on a user. It is `statement_timestamp()` to the millisecond: the time the current statement started, not the transaction (`now()`), so a transaction held open across an expiry sees it pass at its next statement (tested). No function takes a `now`, and the app's role can't write any time column: on `users` it sets facts (the wallet, `adult_confirmed`, a Terms or privacy version), and a trigger stamps each fact's time when it changes and `last_seen_at` on every write. Tests make time pass by moving rows into the past as the owner (`test/support/ageing.ts`).

### Query layer: plain SQL files and typed functions, no query builder

Migrations are numbered `.sql` files a reviewer reads as they are. Queries are tagged templates next to the function that runs them. Every input is checked with zod at the function's door, every row on the way out.

### Test databases

**Unit tests: PGlite 0.6.1 and pglite-socket 0.3.1.** [PGlite](https://pglite.dev) is Postgres compiled to WebAssembly (it reports PostgreSQL 19); [pglite-socket](https://pglite.dev/docs/pglite-socket) serves it over the wire protocol. The tests use postgres.js with the production options over a Unix socket: the real SQL, the real driver, no Docker, no network. PGlite is one database session and runs one transaction at a time, so once migrated every connection runs as `voxsol_app`, owner work goes through `asOwner`, and no two transactions ever overlap.

**Race tests: a real Postgres.** Because PGlite can't make transactions overlap, a missing lock can't fail there. `test/integration/races.test.ts` runs only when `TEST_DATABASE_URL` is set: each race holds a lock, waits until every contender is blocked on it, then lets go. It covers concurrent creates against the 3-pending limit, two `markProposalSubmitted` calls at once (exactly one claims), many audit appends for one user, the last use of an invite, two address book changes with the same number, and the last of 20 places for a send's issued transactions. CI runs it in its own job against `postgres:16.16`. Locally:

```sh
docker run --rm -d --name voxsol-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres pnpm --filter @voxsol/db test:integration
docker stop voxsol-pg
```

It drops and recreates the `voxsol` schema and the `voxsol_app` role: point it only at a throwaway database.

## Schema

Everything lives in the schema `voxsol`. Amounts are whole base units in `numeric(20,0)` (every u64 fits) and travel as decimal strings; nothing goes through a JavaScript number.

- **`users`**: one row per Privy user, with our own UUID as the key every other table uses: the embedded wallet the server has verified (set once; a trigger refuses a change), language and currency, the 18+ confirmation, which Terms and privacy notice versions were accepted, and when. **Never** anything from the Google profile, and never a token.
- **`first_use_statements`** (migration 0010): every first-use statement a user signed: the wallet, both document versions, when they signed it, the signature (stored once only: `first_use_replayed`), and when it arrived by the database's clock. A foreign key holds the wallet to the user's verified one. Written only by `recordFirstUse`, in one transaction with the facts it states on `users` (the wallet, the 18+ confirmation, both acceptances). Never changed or deleted (the immutability triggers), except by `erase_user`: the foreign key cascades, which the trigger lets through while the user is being erased, so `erase_user` itself didn't change.
- **`idempotency_keys`** (0010): a write's answer under a key its client chose: user, key (a UUID), route name, SHA-256 of the request body, status and JSON body, created by the database's clock, primary key (user, key). Written in the write's own transaction (`saveIdempotentAnswer`), read with `checkIdempotencyKey` (`none`, `answered` or `mismatch` for another route or body); the second of two racing writes gets `idempotency_key_taken`. Kept a day: the app can't delete, `voxsol.prune_idempotency_keys()` (`pruneIdempotencyKeys`) does.
- **`invites`** and **`invite_redemptions`**: beta codes, stored only as SHA-256 of the normalized code (100 random bits, so the hash can't be guessed back), with a note, a use limit and count, and an expiry; a user redeems one code. **Never** the code itself; the note is a first name or a group.
- **`contact_changes`** and **`contacts`**: the signed address book. The user signs the state of the whole book on every change, so a server can't serve a contact the user removed. Each change is a row: its number (exactly the user's previous plus one, checked under a per-user lock, so of two racing changes one lands and the other gets `contact_change_out_of_order`), `add` or `remove`, the name and address, the hex SHA-256 of the whole book after it (the route computes and checks it; the database keeps it), the signer (a foreign key holds it to the user's verified wallet), the signature, when the user signed and when it arrived. Changes are never updated or deleted. Contacts are derived from them by a trigger: an `add` makes a contact, a `remove` points it at the removing change, and a removed contact never comes back as the same row. The app role can insert changes and read both tables, nothing else. Names are unique among live contacts in two forms. **The database enforces** `voxsol.contact_name_key(name)`, a generated column the app can't write: Postgres's `normalize(name, NFKC)`, outer spaces trimmed, runs of white space made one space, then `upper` and `lower`, which follow the database's collation character by character (so "MOM" meets "Mom" and both Greek sigmas meet, but "Straße" does not meet "STRASSE"). **The application adds**, under the book's lock, `contactNameKey`: the same steps with JavaScript's locale-free full case mapping, so "Straße" meets "STRASSE". Look-alike letters from other scripts are caught by neither; that needs a confusables check, not built. **What is signed, and who checks it:** the route passes the change number it verified as part of the signed message, and the database stores it, but the database doesn't parse the message, so the route and the browser are what tie the number to the signature. The database checks that the number is the next one and that a signature is stored once only, so an old signed change can't be stored again under a new number (`contact_change_replayed`, tested). **Never** a change the route hasn't verified (below).
- **`proposals`**: the approvals inbox: source, typed intent, the preview as shown and as spoken, the approved bounds, the unsigned transaction or what rebuilds it, a status. A send's recipient is held to its contact by a foreign key on `(contact_id, user_id, recipient_address)`. **The database** allows only pending to approved to submitted to finalized or failed, approved to failed, and pending to expired or cancelled; refuses approval after 10 minutes by its clock (also once marked expired: `proposal_expired`); refuses any update that isn't a move; pins the transaction signature once recorded; caps each user at 3 pending and 10 created in any hour; and lets the app change only the status, signature and failure code, and (0011) the claimed transaction. **Never** a signed transaction, a key or a transcript.
- **`issued_transactions`** (migration 0011): every transaction the server issued for a send proposal, the first and each fresh copy after its blockhash ran short: the SHA-256 of its message bytes, its last valid block height, its fee and its deposit. **The database** takes it only for a send that is pending and inside its 10 minutes, checked under the proposal's row lock (so it takes turns with the claim and with cancelling), at most 20 per proposal counted under the same lock (`conflict`, like a repeated hash), and ties each row to its proposal's own user. Insert-only: no update, delete or truncate for any role but `erase_user`. The submit claim records which one it took (`markProposalSubmitted`'s `claimedTransaction`, kept as `claimed_message_hash` and `claimed_last_valid_block_height`, set once and only to one issued for that proposal); a send with issued transactions must name one, and a send fails only once submitted. `recordIssuedTransaction` commits before it returns on a pool; `listIssuedTransactions` reads them oldest first.
- **`ledger_entries`** and **`ledger_movements`**: swaps, sends and receives. The signature is unique per user (one user's send is another's receive), a proposal is recorded at most once and only as an entry of its own kind, movements carry the USD price and the value in the user's currency, and the status moves submitted to finalized or failed. **Never** a float.
- **`audit_log`** and **`transcript_keys`**: the hash-chained record of each proposal's intent, simulation, approval, signature and outcome, an HMAC of each transcript, and two account kinds (0010): `first_use` (decision, wallet, versions, signed time, signature, screening answer) and `contact_change` (decision, change number, action, address, book hash, signed time, signature, screening answer; never the name). Account entries have no proposal. 0010 replaces the kind check whole: a later migration that adds kinds must list all of them again, and the list lives once in TypeScript, `AUDIT_KINDS` (`src/audit/audit-entry.ts`), which `test/account-audit.test.ts` compares with the check read back from the database and with the `AuditKind` union. **Never** a transcript, audio, a token or a key in the log: each kind has a strict schema.
- **`app_logs`**: our structured server logs, kept 180 days. An event name and up to 16 short fixed fields; text holding an address, a signature or a JWT is refused. The app may insert only (`writeAppLog`, or `writeAppLogs` for up to 100 lines in one statement); `voxsol.prune_app_logs()` deletes what is past 180 days.
- **`sanctions_list`**: one row, the screening list the refresh last accepted (OFAC's SDN Solana addresses, its publication date, the fetch time, the download's `Last-Modified` and `ETag`), with a SHA-256 checksum over all of it, so a damaged row reads as damaged. Not about any user. Outside the checksum, the warnings last raised about it and when (migration 0009), which only `voxsol.note_sanctions_warnings` writes, timed by the database. `recordSanctionsList` stores a list and its warnings in one transaction, under the row's lock, stamps the fetch time from the database's clock (not the caller's), and never replaces a newer list (a later publication, or the same one fetched later) unless the stored row is damaged; it answers `{ written: false }` then. The warnings memory starts afresh whenever the list's content changes.
- **`schema_migrations`**: which migration files have run, with their SHA-256.

### Who can reach what

1. The Data API exposes only `public` unless another schema is added ([Supabase](https://supabase.com/docs/guides/api/using-custom-schemas)). Never add `voxsol`.
2. `anon`, `authenticated` and `service_role` get no `USAGE` on the schema and no privilege in it; every migration revokes them again.
3. Every table has row level security on, and its one policy names `voxsol_app` (`using (true) with check (true)`), so any other non-owner role reads nothing even if a grant leaks (tested).
4. The app logs in as **`voxsol_app`**: created `NOLOGIN` by the first migration, no `BYPASSRLS`, and only what each table grants it: no `DELETE` or `TRUNCATE` anywhere, no `UPDATE` on the audit log, column-level grants elsewhere, and no time columns.

**Follow-up: per-user policies.** The policies trust the role, not the request: the package scopes every query by user, and a test calls every user-scoped function with one user's ID against another's rows. Policies keyed on the user would make the database refuse even a buggy query: `using (user_id = current_setting('voxsol.user_id')::uuid)`. It would take every call running inside a transaction that first runs `select set_config('voxsol.user_id', $1, true)` (transaction-scoped, so it works through the pooler), the triggers and `erase_user` setting it too, and a test that a query without it sees nothing.

Errors are `DbError` with a fixed `code` and, at most, the five-character SQLSTATE: no SQL text, no values, no `detail`.

### The audit chain

- **One chain per user.** A single chain would serialize every append in the app, and erasing one person would break everyone's chain after it.
- **The database writes the chain.** The app inserts the user, kind, proposal and data; a trigger takes the user's chain lock, reads the head, and sets the sequence number, previous hash, time and hash. The app can't write those columns, so it can't fork a chain or store a wrong hash. Two appends for one user queue on the lock.
- **What is hashed.** SHA-256 of the canonical JSON (RFC 8785) of `{"at", "data", "kind", "prev", "proposal", "seq", "user", "v": 1}`: the time as ISO 8601 UTC with milliseconds, the data, the kind, the previous hash in hex (32 zero bytes first), the proposal's UUID or null, the sequence number as a string, and the user's UUID (so a row can't move to another chain). The database builds it with `voxsol.canonical_json` and `voxsol.audit_message`; `src/audit/` builds it independently in TypeScript, and a test checks both agree on control characters, quotes, emoji and Devanagari. Audit data keys are short ASCII names and values strings, integers, booleans and null, so both sort and escape alike.
- **Transcripts** are stored as HMAC-SHA256 under a random key per user (`appendTranscript`), never as a plain hash a short spoken command could be guessed back from. Erasure deletes the key.
- **The new head** comes back from every append. Hand it to the user's browser at each approval: a client that remembers the last head it saw can notice if the newest rows are later deleted or rewritten, which nothing inside the database can. Publishing heads somewhere we don't control is a follow-up.
- **Rows never change**: no privilege for the app, and triggers refuse `UPDATE`, `DELETE` and `TRUNCATE` for every role, on every append-only table (`audit_log`, `contact_changes`, `ledger_movements`; a test checks each has all three). `verifyAuditChain` walks a chain, recomputes every hash and reports the first break (`sequence`, `link`, `data` or `hash`).
- **Erasure**: `eraseUser(db, userId)` with the owner's connection calls `voxsol.erase_user`, which the triggers let through for that user in that transaction only. Every other chain stays whole (tested).

## Known limits and follow-ups

- **Deleting the newest audit rows is undetectable** by anything inside the database: someone with the owner's password who deletes a chain's last rows leaves a shorter chain that still verifies. Only a head kept outside the database shows it: the head each approval hands the browser, and, not built yet, heads published where we don't control them.
- **Transcript HMAC keys are readable by the app role**, so anyone who can read the database (the app's password, a backup) holds both the keys and the HMACs and can still test guesses of short commands. The fix: mix in a secret the database never holds, from the server environment, passed by the route (the HMAC key becomes HMAC(server secret, per-user key)), so a stolen database alone can't test guesses; erasing the per-user key still ends it for good.
- **Per-user row policies** (above, "Who can reach what").

## Set up Supabase (Karan)

1. Create the project in the VoxSol organization, region **South Asia (Mumbai), ap-south-1**. Keep the database password in your password manager.
2. In the Data API settings, check that "Exposed schemas" doesn't list `voxsol`. In the database settings, turn on SSL enforcement.
3. **The certificate.** In Database Settings, SSL Configuration, download the certificate. Print its fingerprint and expiry with `openssl x509 -in prod-ca-2021.crt -noout -fingerprint -sha256 -enddate`, paste the PEM into `SUPABASE_ROOT_CA` in `src/tls/supabase-ca.ts`, and fill in its comment: the dashboard as the source, `SHA-256 fingerprint:` and `Expires:` exactly as Node prints them (`node -e "const c=new (require('crypto').X509Certificate)(require('fs').readFileSync('prod-ca-2021.crt'));console.log(c.fingerprint256, c.validTo)"`); a test checks both. Commit it: it is public.
4. In the **Connect** dialog, copy two strings (the host's `aws-N` index varies): the **session pooler** (port 5432, user `postgres.<project-ref>`) for migrations, and the **transaction pooler** (port 6543) with the user changed to `voxsol_app.<project-ref>` for the app.
5. Run the migrations (below); they create `voxsol_app` without a password. If the first connection fails with `tls_unverified`, the certificate doesn't match the host: stop and ask Supabase which CA signs the pooler.
6. From `psql` (session pooler string, `sslmode=verify-full`, `sslrootcert` the downloaded file): `\password voxsol_app`, then `alter role voxsol_app login;`.
7. Put the transaction pooler string with `voxsol_app` into Vercel as `DATABASE_URL`, production only, sensitive, on stdin. Never the `postgres` password.
8. Enable `pg_cron`, then `select cron.schedule('voxsol-prune-app-logs', '17 3 * * *', 'select voxsol.prune_app_logs()');`.

## Run migrations

```sh
read -rs DATABASE_URL && export DATABASE_URL   # paste the session pooler string; nothing echoes
pnpm --filter @voxsol/db migrate
unset DATABASE_URL
```

It refuses to run without `DATABASE_URL` or without the certificate, never prints the URL, takes an advisory lock, applies every pending file in order in one transaction, and refuses a database where an applied file has since changed. `.gitattributes` keeps `.sql` files in LF, so a checkout can't change their checksums. Never edit a migration that has run anywhere; add the next number.

## What a restore test must check

Supabase's Pro plan keeps 7 daily backups ([backups](https://supabase.com/docs/guides/platform/backups)); restoring replaces the project's data and takes it offline, so test on a copy (restore to a new project, or `supabase db dump` into a scratch project). Then check:

1. `voxsol.schema_migrations` matches the repository's files, and `migrate` against the copy says `Applied: none.`
2. Row counts per table match the source at the backup's time.
3. `verifyAuditChain` reports `ok: true` for every user, with the same heads as the source.
4. Backups don't keep custom role passwords: set `voxsol_app`'s again, then run one read and one write as the app.
5. The security facts hold: `has_schema_privilege('anon', 'voxsol', 'usage')` is false, every table has row level security on and only `voxsol_app` policies, and `voxsol` is not exposed.
6. A `DELETE` on `voxsol.audit_log` fails, as the app and as `postgres`.
7. Write down how long the restore took and the newest row's time.

## For the next builder: calling this from a route

Use `getDb()` from `apps/web/src/server/db.ts`, which creates the pool once per function instance and answers "not configured" until the URL and the certificate exist, and `dbErrorResponse` from `db-response.ts` for the mapping below (`apps/web/src/server/README.md`).

- Add `"@voxsol/db": "workspace:*"` to `apps/web/package.json`. Routes that use it run on Node, not the Edge runtime.
- Take the user from the verified access token only: `upsertUser(db, auth.userId)` gives our `user.id`, which every other function takes. Fill the wallet with `setUserWallet` once checked against Privy.
- **First use:** after verifying the signed statement and the wallet's identity, `recordFirstUse(tx, user.id, { wallet, termsVersion, privacyVersion, signedAt, signature })` does all of it atomically, and an `appendAudit(tx, user.id, { kind: 'first_use', ... })` in the same transaction records it.
- **Transactions for routes:** `transaction(db, work)` passes on exactly what `work` throws (a DbError, or the caller's own error asking for a rollback) and turns any failure outside it (a connection, BEGIN, COMMIT) into `unavailable` or `timeout`, never a driver error. A COMMIT that fails leaves the outcome unknown; a write that must not happen twice saves its answer with `saveIdempotentAnswer` in the same transaction.
- **The address book:** verify the change's signature and recompute the book hash with `@voxsol/solana/message` first, then `applyContactChange(db, user.id, verifiedContactChange(fields))`, where `fields` is `{ changeNumber, action: 'add' | 'remove', name, address, bookHash, signer, signature, signedAt }`. It returns the new `AddressBook`: `{ contacts: { id, name, address, createdAt }[], latest: { changeNumber, action, name, address, bookHash, signer, signature, signedAt, receivedAt } | null }`, which is also what `getAddressBook` serves and the browser verifies. `contact_change_out_of_order` means another device changed the book first: reload, re-sign, retry. `listContactChanges(db, user.id, { limit, after })` pages the history. `verifiedContactChange` checks shapes only; calling it on unverified fields is the one way to store an unchecked change, so don't. An add's name must pass today's contact-name rule (`ContactName` from `@voxsol/intents`); a remove's only the book format's frozen rule (`src/contacts/book-name.ts`, a copy of `isBookName` from `@voxsol/solana/message`, kept apart so this package doesn't pull in the Solana SDK; `test/book-name.test.ts` checks the two agree), so a contact saved under an older rule stays removable.
- **Sending a swap once:** `markProposalSubmitted` is the claim. It returns `{ outcome: 'claimed' }` to exactly one caller, who may send; every other caller, at the same moment or later, gets `{ outcome: 'already_claimed', proposal }` (with the recorded signature) and must not send. It throws only for a proposal that can't be claimed at all (`invalid_transition`, `proposal_not_found`).
- Group related writes in one transaction and pass `tx` on, never `db`: `await db.begin(async (tx) => { const p = await createProposal(tx, user.id, input); await appendAudit(tx, user.id, { kind: 'intent', proposalId: p.id, data }); })`. Return `appendAudit`'s `head` to the browser at each approval.
- Page the ledger with `listLedger(db, user.id, { limit, before: { createdAt, id } })` from the last entry.
- Screening: `sanctionsListStore(db)` fits the screening feature's `SanctionsListStore`; its `write(list, { download, warnings })` is `recordSanctionsList`.
- Scheduled jobs: `expireAllOverdueProposals(db)` expires every user's overdue proposals in one statement; `pruneAppLogs(db)` deletes old logs.
- Map `DbError.code` to HTTP: `invalid_input` 400, `*_not_found` 404, `contact_name_taken`, `contact_change_out_of_order`, `first_use_replayed`, `idempotency_key_taken`, `invite_*`, `invalid_transition`, `proposal_expired`, `conflict`, `wallet_*` 409, `proposal_limit_*` 429, `unavailable`, `timeout` 503, the rest 500. Log with `describeError`, never the message.
- `recordLedgerEntry` trusts its caller about which transactions are the user's: check on chain first.
- `createInvite` and `eraseUser` are for an operator's script with the owner's connection, not a request.
