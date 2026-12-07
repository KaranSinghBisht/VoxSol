# First use: the server side

`POST /api/onboarding` (`first-use-handler.ts`) stores the signed first-use statement, and `GET /api/me` (`features/auth/server/me-handler.ts`) says whether first use is `required` or `done` (`onboarding-state.ts`). Both follow `../contract.ts`. The route is written with the route kit (`src/server/README.md`), which checks the token, the origin, the body and the budget first.

## `POST /api/onboarding`

After the kit's checks, in order:

1. `userId` is the token's own Privy ID, or 403 `wrong_user`.
2. Both versions are `CURRENT_TERMS_VERSION` and `CURRENT_PRIVACY_VERSION` from `../contract.ts`, the same constants the first-use screen signs, or 409 `outdated_version`.
3. `signedAt` is at most 5 minutes old and at most 2 minutes ahead of the server's clock, or 422 `stale_signature`. The browser stamps the time before the passkey or authenticator prompt opens, so 5 minutes covers a user who takes a while there (Privy's own MFA window is 2 minutes) and a slow network; 2 minutes ahead allows a device clock that runs a little fast.
4. If the user already has a wallet, `wallet` is that one, or 403 `wrong_wallet`.
5. The signature verifies over the bytes rebuilt from the fields (`buildSignedMessage(firstUseStatementOf(body))`) for `wallet`, or 422 `signature_invalid`.
6. The wallet is screened against the sanctions list. `listed` is refused with 422 `address_blocked`. `cannot_say` (no current list) does not block first use: every money route screens again and refuses on `cannot_say`.
7. Unless first use is already `done`: `setUserWallet` (once per user; a different wallet is `wrong_wallet`, and a wallet another user holds is refused with the same `wrong_wallet`, never saying whose), then `confirmAdult`, `acceptTerms`, `acceptPrivacyNotice`. Each is its own statement: should one fail, the user stays `required`, and sending the same statement again completes it.
8. An audit fact `first_use` with `decision` (`stored`, `repeat` or `refused`), both versions, `signedAt` and the screening answer (`screening`, and `screeningReason` or `listPublishedOn`). Never the wallet or the signature.

Answer: 200 `{ "onboarding": "done" }`. The same valid statement twice is `done` both times; the second stores nothing new.

`GET /api/me` with a database adds `onboarding`: `done` once the stored row has a wallet, the 18+ confirmation and today's two versions; `required` otherwise, including after either document gets a new version. Without a database it answers exactly `{ "userId" }` as before, with no request budget; if the database fails it answers that again and logs `me.db_failed`, and every route that needs first use still refuses on its own.

## What the server can't check: whose wallet it is

The server holds no Privy app secret, on purpose, so it can't ask Privy which embedded wallet belongs to the signed-in user. What it checks is that the statement was signed by the key of the wallet it names, so whoever posted it controls that key. The browser only ever signs with the session's own embedded wallet, so in normal use they are the same; but a user who signs in and posts a statement made with some other key they control (a wallet outside Privy) would have that wallet bound instead. They gain nothing over their own money: the bound wallet is what every later route requires (`wrong_wallet` otherwise), and on-chain limits and the browser's own checks don't trust the server's binding. The cost is that the binding is "a wallet this user controls", not "this user's Privy wallet".

**The hardening that closes it:** verify a Privy identity token. Once "Return user data in an identity token" is switched on in the Privy dashboard (User management, Authentication, Advanced), Privy issues a JWT per session, ES256, `iss` `privy.io`, `aud` the app ID, `sub` the user's DID, expiring after about an hour, whose `linked_accounts` claim lists the user's linked accounts (https://docs.privy.io/user-management/users/identity-tokens, read 7 Dec 2026). The browser would send it with the statement in a `privy-id-token` header (`useIdentityToken`), and the route would verify it as it verifies the access token and require `wallet` to be the user's embedded Solana wallet in that list. No secret is needed. To confirm first: that the token is signed by the same published keys as the access token (the page doesn't say), that the embedded Solana wallet appears in `linked_accounts`, and that a token issued just after the wallet is created already lists it. It needs that dashboard setting (Karan).

## Contract questions (for the browser lane)

- **No code for a listed wallet.** `ONBOARDING_ERRORS` has nothing for a wallet the sanctions list names, so the route answers `address_blocked` (422), the contacts contract's word (`FIRST_USE_ERRORS`). The browser doesn't parse it as one of its codes and shows "unavailable". Adding `address_blocked: 422` to `ONBOARDING_ERRORS` and a case to `saveProblemOf` would let the screen say so.
- **503 is `not_configured`, not `unavailable`.** With no database every user route answers `not_configured` (the app's word, from `src/server/db-response.ts`); an outage answers `unavailable` with `Retry-After`. The browser treats both as unavailable.
