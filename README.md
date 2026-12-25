# VoxSol

The Solana wallet you can talk to in English, Hindi or Hinglish, and safely hand to an AI.

**Say it. Hear it. Then send.** In Hindi: **बोलो। सुनो। फिर भेजो।** (Bolo. Suno. Phir bhejo.)

![Four screens of VoxSol on a phone: a portfolio in rupees, a spoken command it has understood, the check it shows before you approve, and two requests from Claude waiting for a yes](docs/images/voxsol.png)

> v2 is a rebuild from scratch, funded by the 2026 Solana Microgrant from MLH. The hackathon version (v1, Best Use of Solana at MLH Hacks for Hackers) lives at tag [`v1-hackathon`](https://github.com/KaranSinghBisht/VoxSol/tree/v1-hackathon).

## What it does

- **A wallet of your own in a minute.** Sign in with Google, an email code or a passkey. You get a Solana wallet only you can sign for, with its value in your own currency.
- **Say it or type it.** "Mummy ko 500 rupaye bhejo", "swap 0.1 SOL to USDC", "how much do I have?" You pay people by the names you saved, never by an address read aloud.
- **Hear it before it moves.** VoxSol builds the transaction, tries it on Solana without sending it, and tells you in your language, with an estimate in rupees, exactly what will change. Your passkey approves it.
- **An allowance for the AI.** Put a little money aside, choose who it may pay and how much a day. Solana itself enforces those limits. In this beta each payment still waits for your tap, and one button stops the AI and brings the money home.
- **Let Claude ask.** Connected through MCP, Claude can read your balances and ask for a payment or a swap. The request waits in the app until you say yes.

## Why you can trust it, and where you can't yet

- **The model never writes an address or a transaction.** It returns a typed intent, and code builds the transaction. If only a language model understood your words, VoxSol asks "Did you mean this?" first.
- **The server is not trusted.** Your browser works out for itself what every transaction does, and refuses to sign one that differs from what you approved. Saved contacts carry your own signature, so the server can't add or change one.
- **No key on our servers can move your money.** VoxSol takes no fees.
- **The AI's limits are on-chain,** in the [Swig](https://github.com/anagrambuild/swig-wallet) smart wallet program, not in a prompt.

[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) says who could try to hurt a user, what stops them, and what we already know is not good enough. Every review so far was by AI ([docs/reviews](docs/reviews/2026-12-14-codex/README.md)); no person has reviewed the code yet.

## Status

The invite-only beta is live at [voxsol.app](https://voxsol.app), on Solana mainnet: signing in, the portfolio, receiving, sending, swaps, Activity, voice, typed commands and the AI allowance. The Claude connection is on for the owner's accounts only, until a test with two real Claude accounts passes. [PROGRESS.md](PROGRESS.md) has the story day by day, mistakes included.

## How it is tested

- **More than 8,000 automated tests.** They draw the app's real pages and press the real buttons, in English and Hindi. Behind the pages run the real server routes, the real database schema and a small Solana in memory with the real Swig program on it, so a payment, a swap or a Stop is followed to its end, on good connections and bad ones.
- **Rehearsed on mainnet.** `pnpm rehearse` asks Jupiter for real quotes, checks real sends and swaps, and walks the whole AI allowance through the app's own code on a copy of mainnet. It sends nothing.
- **Voice is measured.** 320 real transcripts of spoken commands are a permanent test of what each one is taken to mean ([how voice was chosen](apps/web/src/features/voice/README.md#which-mode)).
- **The tests were tested.** On 24 December a script broke the code in one small place at a time (a flipped comparison, a dropped check, a wrong number), thousands of times, to see whether a test noticed. PROGRESS.md has the counts and what is still missed.

## Monorepo layout

| Path                      | What it is                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                | Next.js 16 app: a mobile-first PWA in English and Hindi, with a nonce-based Content-Security-Policy                                                            |
| `packages/intents`        | Typed intents with strict tool-use JSON Schemas, exact decimal amounts, the token registry (mints, decimals) and the contact-name rule                         |
| `packages/spoken-preview` | Turns a simulated balance change into Hindi or English, using decimals from the registry: exact on screen, "at most" or "at least" in speech                   |
| `packages/solana`         | The check the browser runs before any signature (decode, instruction allowlist, simulation, verification), signed messages, and the server-only Jupiter client |
| `packages/commands`       | A rule-based parser from Hindi, English and Hinglish commands to typed intents, with its evaluation set and real speech transcripts                            |
| `packages/db`             | The Postgres schema and queries: users, the signed address book, proposals, the ledger, the hash-chained audit log, the sanctions list                         |
| `packages/allowance`      | The AI allowance on Swig: hand-written instruction builders and tests that run the real program (see its README for the findings)                              |
| `apps/emergency`          | A static page for the day voxsol.app is down or not trusted: stop the AI and bring an allowance's money home with your own wallet                              |

Inside `apps/web/src/features`, each folder is one part of the app. The ones that touch money, voice or Claude have a README that says how they work and why.

## Run it locally

You need Node 22 (see `.nvmrc`) and pnpm, which corepack provides at the version pinned in `package.json`.

1. Install the dependencies:

   ```bash
   corepack enable
   pnpm install
   ```

2. Copy the environment template: `cp apps/web/.env.example apps/web/.env.local`
3. In `apps/web/.env.local`, set `NEXT_PUBLIC_PRIVY_APP_ID` to your app ID from the [Privy dashboard](https://dashboard.privy.io). The portfolio also needs `HELIUS_API_KEY`; without it, it shows an error. With `JUPITER_API_KEY` it shows prices too; without it, it shows your balances without prices. `NEXT_PUBLIC_PRIVY_CLIENT_ID` is optional, and nothing else needs a value yet.
4. Run `pnpm dev` and open http://localhost:3000. To look at every screen without signing in, open http://localhost:3000/en/preview (development only).

To try it on a phone, reach the dev server through an HTTPS tunnel and add the tunnel's origin to the Privy app's allowed origins. Privy's embedded wallet refuses plain `http` everywhere except `localhost`, so a LAN address such as `http://192.168.1.5:3000` won't work.

The same checks CI runs:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm format` formats everything with Prettier.

## Deployment

The beta runs at https://voxsol.app and is invite-only: an allowlist in Privy decides who can sign up.

- **Hosting.** Vercel builds `apps/web` from the `v2` branch (`main` after launch). A production build goes live only after both CI jobs on GitHub have passed for the same commit: the main job, and the database race tests on a real Postgres. Functions run in Mumbai (`bom1`) on Node 22.
- **Environment.** Production has ten variables, set in Vercel and nowhere else. Two are public: `NEXT_PUBLIC_PRIVY_APP_ID` (the production Privy app, separate from the development one) and `SITE_ORIGIN` (`https://voxsol.app`, the only origin a state-changing request may come from). Five are secrets: `HELIUS_API_KEY`, `JUPITER_API_KEY`, `SARVAM_API_KEY`, `CRON_SECRET` (the daily jobs answer only to it) and `DATABASE_URL` (the app's own database login, never the owner's). Three are the switches below. The Privy app secret is deliberately not set: the server checks sign-ins against Privy's public keys and needs no secret. Preview builds have no variables, so they show a setup notice and sign nobody in. `apps/web/.env.example` documents every variable.
- **Switches.** `VOICE_ENABLED` (voice), `ASK_MODEL_ENABLED` (the language model behind typed and spoken commands) and `MCP_ENABLED` (the Claude connection, for the owner's accounts only) are on when they are exactly `1`; otherwise their routes answer 404. `AI_PAUSED` set to `1` stops voice, the model and Claude's requests at once, and the wallet still works by hand. The AI allowance's switch is in its code (`ALLOWANCE_ENABLED`). Each feature's README lists what must be true first.
- **Paid calls are capped** in the database before they are made: Rs 10 a day for each person and Rs 1,000 a month for the app, from prepaid credit.
- **Daily jobs.** Vercel runs three (`apps/web/vercel.json`): the sanctions list refresh, a check of the beta tokens' issuer powers, and clean-up.
- **One address.** `www.voxsol.app` and the project's `vercel.app` address redirect to `https://voxsol.app`, the only origin the production Privy app accepts.
- **Search engines** are asked not to index the site until sign-ups open.

To check a deployment, run the HTTP smoke test against it. It only reads. The two flags say which switches it should find on:

```bash
pnpm smoke https://voxsol.app --voice-on --ask-on
```

To rehearse on mainnet, with your own Helius and Jupiter keys in the environment: sends and swaps up to the passkey for a public wallet, and the whole AI allowance (setup, a payment, a swap, Stop, the fee money home and Move home) on a copy of mainnet. It sends nothing:

```bash
pnpm rehearse
```

If something goes wrong with money or data, [docs/RUNBOOK.md](docs/RUNBOOK.md) says what to do, in order.

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

One test fixture, `packages/allowance/test/fixtures/swig.so`, is a third-party binary licensed under the GNU AGPL-3.0, with its own notice in [`packages/allowance/test/fixtures/README.md`](packages/allowance/test/fixtures/README.md).
