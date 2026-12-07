# First use: the server side

`POST /api/onboarding` (`first-use-handler.ts`) stores the signed first-use statement, and `GET /api/me` (`features/auth/server/me-handler.ts`) says whether first use is `required` or `done` (`onboarding-state.ts`). Both follow `../contract.ts`. The route is written with the route kit (`src/server/README.md`), which checks the token, the budget, the origin, the body (up to 16 KiB here: the identity token lists every linked account) and the database first.

## Before first use can work: switch on identity tokens (Karan)

In the Privy dashboard for the production app, **User management, Authentication, Advanced: switch on "Return user data in an identity token"**, then do the same for the development app. Until it is on, Privy issues no identity token, the browser has none to send, and **first use cannot complete**: the screen says it couldn't confirm the wallet belongs to the account. Nothing is live on this route yet, so refusing is the safe state.

## The first real identity token: what to confirm

Before anyone relies on first use, take one identity token from a real sign-in on the production app (the browser's `getIdentityToken()`, from the developer tools console, never pasted anywhere public) and check, by decoding it locally:

1. Its key ID (`kid` in the header) is in the production app's key set, `https://api.privy.io/v1/apps/<production app ID>/jwks.json`, the same set the access token's key comes from.
2. The embedded Solana wallet appears in `linked_accounts` with `type: wallet`, `wallet_client_type: privy` and `chain_type: solana`, exactly once, and whether the entry carries an `id` (Privy's node SDK reads one for newer wallets).
3. A token issued right after "Create my Solana wallet" already lists the wallet (sign in, create the wallet, then read the token without signing out).
4. Its length is under the 12,000 characters the server accepts (`IdentityToken` in `../contract.ts`), with room to spare.
5. A token from the development app is refused by production (its `aud` is the other app ID): post it to `/api/onboarding` on the live site from a test account and expect `identity_unverified`.
6. With an access token alone (no passkey), linking a Solana wallet that claims `walletClientType: 'privy'` is refused by Privy, or at least never appears in `linked_accounts` as `wallet_client_type: privy`. If it does appear, the exactly-one rule above still refuses first use for that account, but tell Privy.

## `POST /api/onboarding`

After the kit's checks, in order:

1. `userId` is the token's own Privy ID, or 403 `wrong_user`.
2. Both versions are `CURRENT_TERMS_VERSION` and `CURRENT_PRIVACY_VERSION` from `../contract.ts`, the constants the first-use screen signs, or 409 `outdated_version`.
3. `signedAt` is at most 5 minutes old and at most 2 minutes ahead of the server's clock, or 422 `stale_signature`. The browser stamps the time before the passkey or authenticator prompt opens, so 5 minutes covers a user who takes a while there (Privy's own MFA window is 2 minutes) and a slow network; 2 minutes ahead allows a device clock that runs a little fast.
4. If the user already has a wallet, `wallet` is that one, or 403 `wrong_wallet`.
5. **The identity token** (`features/auth/server/identity-token.ts`): verified against Privy's published keys for the app (ES256, `iss` privy.io, `aud` the app ID, live `exp`), its `sub` must be the access token's user, and its `linked_accounts` must list **exactly one** embedded Solana wallet (`type` wallet, `wallet_client_type` privy, `chain_type` solana), and it must be `wallet`. Otherwise 403 `identity_unverified`. Exactly one, because Privy's SDK can link a Solana wallet with the access token alone and sends a wallet type the client chooses: if Privy stored `privy` as claimed, an attacker could make their own key look embedded, and a second "embedded" entry is refused rather than trusted. Keys that can't be fetched answer 503 `unavailable` and log `onboarding.identity_unavailable`.
6. The signature verifies over the bytes rebuilt from the fields (`buildSignedMessage(firstUseStatementOf(body))`) for `wallet`, or 422 `signature_invalid`. It is kept as the evidence of acceptance.
7. The wallet is screened (`screening: 'refuse_listed'`). Listed is refused with 422 `address_blocked`, and that refusal is audited; the screen shows a final "blocked" state with the support address. "Cannot say" doesn't block first use: every money route screens again under `clear_only`.
8. A refused wallet's audit entry is written in a transaction of its own (`call.recordRefusal`), which never stands for the route's answer.
9. Unless first use is already `done`, one transaction: `recordFirstUse` (binds the wallet once, records the 18+ confirmation and both acceptances, and stores the statement in `first_use_statements`), then a `first_use` entry in the hash-chained audit log (decision, wallet, versions, `signedAt`, signature, the screening answer). A wallet already bound to another user is `wrong_wallet`, never saying whose. The same statement sent twice at once stores once (`first_use_replayed`) and both answers are `done`; an old statement sent again after the user became `required` (a new document version) is 422 `signature_invalid`: a statement counts once, so they sign a new one. A user already `done` who sends a new statement gets `done` and nothing is stored.

Answer: 200 `{ "onboarding": "done" }`.

**Why step 5 exists.** Without it, someone holding a victim's access token (but not their passkey) could make a fresh keypair, sign the statement with it and post it: their key would become the victim's wallet for good (the database refuses any later change), the 18+ confirmation and the Terms would be recorded without the victim, and the victim would get `wrong_wallet` from then on. The identity token is Privy's own statement of which embedded wallet the account has, and a fresh key is in no account's list. A test replays exactly this attack.

`GET /api/me` with a database adds `onboarding`: `done` once the stored row has a wallet, the 18+ confirmation and today's two versions; `required` otherwise, including after either document gets a new version. Without a database it answers exactly `{ "userId" }` as before, with no request budget. If anything fails after sign-in (the database, or a bug, which is also reported), it answers that again, and every route that needs first use still refuses on its own.

## Runbook: a wallet bound wrongly

The database refuses to change a bound wallet for any role (`users_stamp` raises `VX007`), and statements, contact changes and audit entries can't be updated or deleted either. So there is no "unbind": there is **erasure**, the one path the triggers already let through.

1. Confirm out of band that the person asking is the account's owner (their Google account, from support@voxsol.app), and write down what happened: the account, the wrong wallet, when, how it was noticed.
2. Check the wrong wallet holds nothing of theirs: a wallet that isn't their Privy wallet can't have been used to sign their sends (the browser signs with the session's own wallet), but look at its contacts and proposals anyway.
3. As the owner (the session pooler string, never the app's), run `select voxsol.erase_user('<their users.id>')` (or `eraseUser` from an operator script). It deletes their rows in every table in one transaction, first-use statements and idempotency keys included (their foreign keys cascade), and leaves every other user's audit chain whole.
4. They sign in again: a new row, `/api/me` says `required`, and they confirm first use with their real wallet.

What erasure loses: their address book, proposals, ledger and audit chain on our side (their money is on chain and untouched). If that history must be kept, the alternative is a reviewed, owner-run migration in one transaction that, for that one user only, sets `voxsol.erasing` the way `erase_user` does, deletes the wrongly signed rows (`first_use_statements`, `contact_changes` and the `contacts` derived from them), disables `users_stamp` with `alter table ... disable trigger` long enough to set `wallet_address` and `wallet_verified_at` to null and clear the acceptances, re-enables it, and appends nothing to the audit chain (the app can't, and a hand-made row wouldn't verify). Prefer erasure.

## Contract notes

- With no database, every user route answers 503 `not_configured` (in `KIT_ERRORS`, which the contract spreads); an outage answers `unavailable` with `Retry-After`. The browser shows both as unavailable.
