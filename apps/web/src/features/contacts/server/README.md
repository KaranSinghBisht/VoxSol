# The signed address book: the server side

`GET /api/contacts` (`book-handler.ts`) and `POST /api/contacts/changes` (`change-handler.ts`, with the pure checks in `change-checks.ts`) follow `../contract.ts`. Both are written with the route kit (`src/server/README.md`), which checks the token, the origin, the body and the budget first, and both need first use (403 `onboarding_required` until `POST /api/onboarding` has stored it).

The server stores the book; it never vouches for it. The browser verifies the latest change's signature against its own session's wallet and recomputes the hash from the contacts it is served (`../verify-book.ts`). A test serves a book from this route to that very function.

## `GET /api/contacts`

200 with the live contacts (name and address only) and the latest change in the contract's field names (`change`, `bookAfter`, and `signedAt` exactly as signed), or `latestChange: null` for a book never changed. The wallet isn't sent back.

## `POST /api/contacts/changes`

After the kit's checks, in order:

1. `wallet` is the wallet stored for the user at first use, or 403 `wrong_wallet`.
2. `signedAt` is at most 5 minutes old and 2 minutes ahead of the server's clock, or 422 `stale_signature` (the onboarding README says why these windows).
3. The signature verifies over the bytes rebuilt from the fields (`buildSignedMessage(bookChangeOf(body))`), for that wallet, or 422 `signature_invalid`.
4. Against the book as the database holds it now (`getAddressBook`):
   - `change` is the latest number plus 1 (1 for a new book), or 409 `change_conflict`. A replayed old change fails here.
   - An add: the name passes today's whole rule (`isContactNameLine`: `contactNameProblem` from `@voxsol/intents`, no line break, at most 64), or 422 `invalid_name`; no contact has the same `contactNameKey` (the application's key, which folds look-alikes; the database keeps a looser one of its own), or 409 `name_taken`; the address isn't the user's own wallet, or 409 `address_is_wallet`; the book holds fewer than `MAX_CONTACTS` (100), or 409 `limit_reached`.
   - A remove: a contact with exactly that name and address, or 409 `contact_not_found`.
   - `bookAfter` is `addressBookHash(bookAfterChange(contacts, change))`, or 409 `book_mismatch`.
5. An added address is screened (`screening: 'refuse_listed'`). Listed is refused with 422 `address_blocked`, and that refusal is audited. "Cannot say" doesn't block saving a contact: a send to it screens again under `clear_only` and refuses unless clear, and the screen never presents a saved contact as checked.
6. In one transaction: `applyContactChange` (the database checks the number again under the book's lock, and the signature is stored once only), then the hash is recomputed from the contacts the database now holds; if it isn't the signed `bookAfter`, the answer is 409 `book_mismatch` and the transaction rolls back (logged as `contacts.stored_book_mismatch`: it would be a bug, or a stale read, which a test pins by serving a book that leaves a contact out under the right number). Then, in the same transaction, a `contact_change` entry in the hash-chained audit log: decision, change number, action, address, book hash, `signedAt`, signature and, for an add, the screening answer. Never the name, which stays in `contact_changes`.

Answer: 201 `{ "change": <number> }`.

**When the checks pass but the database refuses.** Another device changed the book between step 4's read and step 6. The database's own refusal decides, and each means "reload": `contact_change_out_of_order` (the number is taken) and `contact_change_replayed` answer 409 `change_conflict`; if the other device added the same name, `contact_name_taken` answers 409 `name_taken`; if it removed the same contact, 409 `contact_not_found`. The browser reloads the book on all of them (`changed_elsewhere`), and the user signs again on the new book. Nothing of the refused change is stored.

Idempotency keys: `none`. A change number is used once, so a retry after a commit of unknown outcome can't store a second record: it answers `change_conflict`, and the browser reloads and sees whether its change landed.

A remove checks the name only by the book format's frozen rule (`@voxsol/db`'s copy of `isBookName`), so a contact saved under an older, looser name rule stays removable after the add rule tightens.

## The owner's ten-minute test (first use and contacts)

Once a database exists (`packages/db/README.md`, "Set up Supabase"), the migrations have run, the sanctions refresh has stored a list, and identity tokens are on in the Privy dashboard (`../../onboarding/server/README.md`). Use the browser's developer tools, Network tab, to see each answer. Use your test accounts and a throwaway wallet; nothing here moves money.

1. **Before anything:** sign in with your main test account. `GET /api/me` answers `"onboarding": "required"` and the first-use screen shows.
2. **First use:** tick the three boxes and confirm with your passkey. `POST /api/onboarding` answers 200 `{"onboarding":"done"}` and the screen goes. Reload: `/api/me` says `done`, and the screen stays away.
3. **An empty book:** the contacts section loads; `GET /api/contacts` answers `{"contacts":[],"latestChange":null}`.
4. **Add:** add "Mom" with your second test account's wallet address. One passkey prompt; `POST /api/contacts/changes` answers 201 `{"change":1}` and Mom appears. Reload: still there.
5. **Two tabs:** open the app in a second tab. Add "Ravi" in the first tab (201, change 2). In the second tab, without reloading, add "Priya": it answers 409 `change_conflict`, the section says the book changed elsewhere and reloads; add Priya again: 201, change 3.
6. **Remove:** remove Mom: 201, change 4. Reload: gone.
7. **Clock:** set your computer's clock 10 minutes ahead and add someone: 422 `stale_signature`, and the screen asks you to check your clock. Set the clock back.
8. **Another user:** sign in with your second test account in a private window. Its own first-use screen shows, and after it its book is empty: books are per user.
9. **Another site:** in a terminal, `curl -si -X POST https://voxsol.app/api/contacts/changes -H 'origin: https://example.com' -H 'content-type: application/json' -d '{}' | head -1` prints `HTTP/2 401`. Never paste a token into a terminal.
10. **The records:** in Supabase's table editor, `voxsol.users` has your wallet, `adult_confirmed_at` and both versions with their times; `voxsol.first_use_statements` has your signed statement; `voxsol.contact_changes` has changes 1 to 4 with signatures; `voxsol.audit_log` has a `first_use` entry and four `contact_change` entries for your user ID, in one chain (`verifyAuditChain` says `ok`); `voxsol.app_logs` has `api.refused` lines for steps 5 and 7 and no address anywhere.

If every save answers 403 `forbidden_origin`, either `SITE_ORIGIN` disagrees with Vercel's production domain (the logs say `api.site_origin_unusable` with `site_origin_disagrees`) or the Vercel project's "Automatically expose System Environment Variables" setting is off: the server can't tell its own origin, so it refuses every write. If first use says it couldn't confirm the wallet, identity tokens are still off in Privy's dashboard.

**Until a database exists** (the live site today): `/api/me` answers `{"userId":...}` exactly as before, so no first-use screen shows; the contacts section says contacts aren't available yet, because `GET /api/contacts` answers 503 `not_configured`; and every new route answers 401 without a token.
