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
- **Portfolio.** Your SOL (wrapped SOL counted as SOL), USDC and USDT, with a total and its 24-hour change in your own currency: any of the 30 currencies the European Central Bank publishes. The default comes from your time zone, then your browser's languages, and a switch changes it. Balances come from Helius, prices from Jupiter and exchange rates from Frankfurter, all called from the server, so neither API key reaches the browser.
- **Add money.** Your address with a QR code that exchange apps can scan, a reminder to send on the Solana network only, and a note to bring 0.05 SOL along with any USDC for fees.
- **English-first.** The English pages now carry an English tagline, "Say it. Hear it. Then send.", and talk about your own currency rather than rupees. Hindi keeps "बोलो। सुनो। फिर भेजो।".
- **Reviewed.** The independent review approved the slice after two fixes, both made before the commit. The Helius key now travels in a request header instead of the URL, because Next.js records fetch URLs in its tracing spans and a tracing service added later would have received the key. And balances are read per token, so a wallet with thousands of token accounts (or spam ones) can't slow the card or break it. Tested in Chrome with the test account in English and Hindi, and live against a large public wallet. 564 tests pass.
- **External audit fixes.** An outside audit of `cbc8dd2` found problems in the transaction preview, the session and recovery screens, the Content-Security-Policy and two dependencies. All are fixed, in three parts:
  - Previews, before any signing exists: amounts are exact decimal strings resolved to whole base units, so 0.0000000001 SOL and 1e100 SOL are refused; the screen states exact amounts and the recipient ("You send 1,000.01 SOL to Mummy (7xKX…gAsU)", not "You send 1,001 SOL"), while speech may round but then says "at most" or "at least"; the fee is kept in SOL with an optional price; rounding is exact arithmetic that no longer depends on the browser; and the contact-name filter catches disguised addresses, including ones without a digit, without rejecting long real names.
  - Sign-in and recovery: an expired session asks you to sign in again instead of blaming the network; wallet creation can no longer hang (a 20-second limit, "Check again" and "Create my Solana wallet"); finished safety rows keep "Manage" and "Change backup email"; a mistyped email code no longer shows a false error; Hindi pages carry a guide beside every button that opens Privy's English-only screens; and a first visit downloads Privy only when you tap "Sign in": 11 JavaScript files (200 KB gzipped) instead of 28 (648 KB).
  - Platform: every HTML page now gets the CSP, including the 404s the audit found; unknown `/api` paths answer in JSON; CI starts the production build and checks the real headers over HTTP, then runs `pnpm audit`; `ws` is overridden to 8.23.1; and the `zod` advisory, which only reaches Privy's unused WalletConnect code, is documented and ignored (SECURITY.md).
- **Reviewed.** The independent review approved the three parts after two fixes, both made before the commit: a stuck screen when Privy loads but can't start now offers "Try again", and the contact-name filter no longer lets a digit-free address through. Tested in Chrome with the test account: the first-visit "Sign in" loads Privy and finds the existing session without a login window, a reload skips the tap, the finished rows show "Manage", and the Hindi guides sit beside their buttons. 932 tests pass, and the HTTP smoke test passes 16 of 16.

### Follow-ups for the next pass

- Portfolio: every currency change refetches balances and prices, and the server keeps working after the browser cancels. Return values in USD and convert in the browser (or cache per address for about 30 seconds), and pass the request's abort signal to the upstream calls.
- Portfolio: a failed refresh replaces the holdings on screen with the error, and keyboard focus is lost. Keep the last good holdings and show the error beside them.
- Exchange rates: on a cold start during a Frankfurter outage, every request waits for the 8-second timeout. Pause retries for a minute even when nothing is cached.
- Privacy: the portfolio request puts the wallet address in the URL, so it lands in the host's request logs next to the IP address. Fine for the beta, and it goes away once the server takes the address from the user record; until then, say so in the privacy notice.
- Spoken previews read amounts in rupees only. Speak them in the user's chosen currency, like the portfolio.
- Before HttpOnly cookies go on in production, check that `getAccessToken()` still returns a token in cookie mode. If it doesn't, `/api/me` must read the `privy-token` cookie, and every route that changes state needs CSRF protection (SameSite=Strict and an Origin check).
- Before the first route that changes state: a signed-out session's token still works until it expires (up to an hour), so decide whether to check the session ID against Privy.
- Send CSP violation reports to Sentry once it is set up.
- Privy 3.52.1's email-linking screen makes React warn in development (`stacked` passed to an HTML element). It's inside Privy, harmless, and absent from production builds; recheck on the next Privy upgrade.
- `@voxsol/spoken-preview` bundles what it uses from `@voxsol/intents` before it is published to npm.
- Contacts: speech names a contact without its address, so two contacts with the same name sound alike. The address book must require names that are unique and hard to confuse, and the browser check must bind the full address, since a ground vanity address can match a short 4 + 4 form.
- Contact names: phone numbers split by `_`, `/`, `,` or invisible marks still pass the long-digit check.
- A signed-in visit downloads about 42 KB more than before (Privy's Solana entry, for wallet creation). Move the missing-wallet screen into its own chunk if that matters on phones.
- CSP residuals: missing files under `/_next/static/` and `/_vercel/` still return an HTML 404 without a CSP. SECURITY.md has the evidence that the page has no injection sink.
- On every Privy upgrade, re-check the `zod` advisory ignore (SECURITY.md) and the `ws` override.
- Run with a real account before launch: "Manage" in Privy's MFA modal, "Change backup email" swapping only after the code, a forced 401 showing "Sign in again", a 503 with Retry-After retrying once, "Create my Solana wallet", and a mistyped then corrected backup code.
