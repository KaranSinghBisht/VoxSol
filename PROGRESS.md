# Progress

Notes on the VoxSol v2 build for the 2026 Solana Microgrant. A new entry lands every Sunday and on 31 Dec 2026.

## Week 1: 1 to 6 Dec 2026

### 2 Dec 2026

- **Plan reset.** v2 becomes a full wallet you talk to in Hindi, English or Hinglish: rupee previews built from transaction simulations, passkey approval, and an on-chain allowance for AI agents, including Claude through MCP.
- **Domain.** `voxsol.app` is registered, with DNSSEC on.
- **v1 tagged.** The hackathon code is preserved at tag `v1-hackathon` (commit `e10ab92`) and stays on `main` until v2 launches.
- **v2 scaffold** on the `v2` branch:
  - a pnpm monorepo with strict TypeScript, ESLint, Prettier and CI (typecheck, lint, test, build);
  - a Next.js 16 app shell in English and Hindi, with security headers and a per-request nonce Content-Security-Policy;
  - `@voxsol/intents`: the typed intents the model may return, which reject anything that looks like an address;
  - `@voxsol/spoken-preview`: balance changes read back in Hindi or English, in rupees, as text or as speech.
- **Reviewed.** An independent code review found 12 issues (none blocking) and all were fixed before the first commit: rounding now never overstates a guaranteed minimum, the address filter catches split and disguised addresses, unknown prices read as "price unavailable", and lint works on a fresh clone. 212 tests pass.

- **CI on GitHub** passes every check. The first run failed while setting up pnpm, because the corepack bundled with Node 22 can't start pnpm 12; CI now installs corepack 0.34.7 first.

### 3 Dec 2026

- **Sign-in.** Privy's development app is set up: Google, an email code or a passkey; outside wallets off; every new user gets a Solana wallet and no Ethereum wallet; signing asks for a passkey or an authenticator code, remembered for 2 minutes (Privy's default is 15); only `localhost` may use the development app; and no server signing keys exist, so our server can't sign for anyone.
- **Sign-in in the app.** The home page signs you in and shows your Solana wallet address, in English and Hindi. The server checks each request's Privy token against Privy's published keys, which needs no secret, and `/api/me` answers only to a valid token. The page's Content-Security-Policy admits Privy's sign-in and nothing more.
- **Reviewed.** An independent review approved the slice after fixes, and all four should-fix items were fixed before the commit: a failed copy now says so and the full address is shown, server-side faults are logged, outside wallets are switched off explicitly in code, and `/api/me` has its own tests. The re-check approved the fixes, and its small follow-ups are done too: the wallet shown is exactly the one Privy's signing hooks use. 327 tests pass.
- **First real sign-in works.** On `localhost`, a test Google account signed in, Privy created its Solana wallet, the app showed the address, and the server accepted the login (`GET /api/me` 200). Privy labels the wallet a standard `privy` embedded wallet at index 0, which is what the app's wallet check expects.
- **Account safety.** Once you're signed in, a checklist asks for three things, because Privy can't recover a locked account: a passkey that approves payments, an authenticator app as its backup, and a backup sign-in on a different inbox (a Gmail spelling or `+tag` of the same inbox doesn't count). The passkey and the authenticator use Privy's own MFA screens. Tested end to end on `localhost` with the test account: all three done, and still done after a fresh load, in English and Hindi.
- **Reviewed.** The independent review caught a broken email swap: it removed the old address before the new one was verified. It now uses Privy's own change-email screen, which swaps only once the new inbox is verified. Also fixed: link errors from Privy's passkey screen no longer show under the backup row, the wording warns against an inbox that forwards to the first one, removing a passkey from approvals keeps it as a sign-in, and the tests use placeholder addresses. 354 tests pass.

### Follow-ups for the next pass

- Before HttpOnly cookies go on in production, check that `getAccessToken()` still returns a token in cookie mode. If it doesn't, `/api/me` must read the `privy-token` cookie, and every route that changes state needs CSRF protection (SameSite=Strict and an Origin check).
- "Creating your wallet…" has no time limit: add a message for when Privy takes too long, so a failed wallet creation can't leave the screen waiting forever.
- Before the first route that changes state: a signed-out session's token still works until it expires (up to an hour), so decide whether to check the session ID against Privy.
- Treat a 401 from VoxSol's API as "sign in again".
- Send CSP violation reports to Sentry once it is set up.
- Privy's sign-in and MFA screens are English only. Decide before launch whether that's acceptable for Hindi users or whether VoxSol needs its own screens around Privy's headless calls.
- Backup sign-in: a mistyped code in Privy's email screen fires a link error while the screen is still open, so the row's "That didn't finish" alert can appear (and be announced) behind it. Clear the alert on any email or Google success, keep the flow open until success or a closed screen, and show the alert only after Privy's screen has closed.
- Privy 3.52.1's email-linking screen makes React warn in development (`stacked` passed to an HTML element). It's inside Privy, harmless, and absent from production builds; recheck on the next Privy upgrade.
- Contact names: strip every non-letter, non-digit character before the address check (dots, underscores, slashes, commas and invisible marks still split an address), and confirm a match by decoding it to 32 bytes, so long real names stop being rejected.
- `networkFeeInr` accepts `null` and reads "network fee, price unavailable" instead of "no network fee".
- `@voxsol/spoken-preview` bundles what it uses from `@voxsol/intents` before it is published to npm.
