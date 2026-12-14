# VoxSol

The Solana wallet you can talk to in English, Hindi or Hinglish, and safely hand to an AI.

**Say it. Hear it. Then send.** In Hindi: **बोलो। सुनो। फिर भेजो।** (Bolo. Suno. Phir bhejo.)

> v2 is a rebuild from scratch, funded by the 2026 Solana Microgrant from MLH. The hackathon version (v1, Best Use of Solana at MLH Hacks for Hackers) lives at tag [`v1-hackathon`](https://github.com/KaranSinghBisht/VoxSol/tree/v1-hackathon).

## What v2 is

- Sign in with Google and get a self-custody Solana wallet, with your portfolio in your own currency.
- Swap and send by voice, by typing, or from Claude through MCP.
- Before anything moves, VoxSol simulates the transaction and reads the result back in your language and your currency. A passkey approves it.
- AI agents can only spend from an allowance whose limits the blockchain enforces.
- The model never produces addresses or raw transactions. It returns a typed intent, and code builds the transaction.

Status: the invite-only beta is live at [voxsol.app](https://voxsol.app). Signing in, the portfolio, receiving, sending, swaps, Activity and the AI allowance are on. The allowance went on on 14 Dec after an AI review ([docs/reviews](docs/reviews/2026-12-14-codex/README.md)); no person has reviewed it yet. The Claude connection is on while only the owner's accounts can sign in, until a test with two real Claude accounts passes, and voice is built and off until its phone test. See [PROGRESS.md](PROGRESS.md).

## Monorepo layout

| Path                      | What it is                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                | Next.js 16 app: a mobile-first PWA shell in English and Hindi, with a nonce-based Content-Security-Policy                                                      |
| `packages/intents`        | Typed intents with strict tool-use JSON Schemas, exact decimal amounts, the token registry (mints, decimals) and the contact-name rule                         |
| `packages/spoken-preview` | Turns a simulated balance change into Hindi or English, using decimals from the registry: exact on screen, "at most" or "at least" in speech                   |
| `packages/solana`         | The check the browser runs before any signature (decode, instruction allowlist, simulation, verification), signed messages, and the server-only Jupiter client |
| `packages/commands`       | A rule-based parser from Hindi, English and Hinglish commands to typed intents, with its evaluation set                                                        |
| `packages/db`             | The Postgres schema and queries: users, the signed address book, proposals, the ledger, the hash-chained audit log, the sanctions list                         |
| `packages/allowance`      | The AI allowance on Swig: hand-written instruction builders and tests that run the real program (see its README for the findings)                              |
| `apps/emergency`          | A static page for the day voxsol.app is down or not trusted: stop the AI and bring an allowance's money home with your own wallet                              |

## Run it locally

You need Node 22 (see `.nvmrc`) and pnpm, which corepack provides at the version pinned in `package.json`.

1. Install the dependencies:

   ```bash
   corepack enable
   pnpm install
   ```

2. Copy the environment template: `cp apps/web/.env.example apps/web/.env.local`
3. In `apps/web/.env.local`, set `NEXT_PUBLIC_PRIVY_APP_ID` to your app ID from the [Privy dashboard](https://dashboard.privy.io). The portfolio also needs `HELIUS_API_KEY`; without it, it shows an error. With `JUPITER_API_KEY` it shows prices too; without it, it shows your balances without prices. `NEXT_PUBLIC_PRIVY_CLIENT_ID` is optional, and nothing else needs a value yet.
4. Run `pnpm dev` and open http://localhost:3000.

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
- **Environment.** Production has six variables, set in Vercel and nowhere else: `NEXT_PUBLIC_PRIVY_APP_ID` (the production Privy app, separate from the development one), `SITE_ORIGIN` (`https://voxsol.app`, the only origin a state-changing request may come from) and the secrets `HELIUS_API_KEY`, `JUPITER_API_KEY`, `CRON_SECRET` (the daily jobs answer only to it) and `DATABASE_URL` (the app's own database login, never the owner's). The Privy app secret is deliberately not set: the server checks sign-ins against Privy's public keys and needs no secret. Preview builds have no variables, so they show a setup notice and sign nobody in. `apps/web/.env.example` documents every variable.
- **Daily jobs.** Vercel runs three (`apps/web/vercel.json`): the sanctions list refresh, a check of the beta tokens' issuer powers, and clean-up.
- **Three switches.** The AI allowance's is in its code (`ALLOWANCE_ENABLED`, on since 14 Dec). The Claude connection (`MCP_ENABLED`, on since 14 Dec for the owner's accounts only) and voice (`VOICE_ENABLED`, with a provider key, off) answer 404 until their variables are set. Each feature's README lists what must be true first.
- **One address.** `www.voxsol.app` and the project's `vercel.app` address redirect to `https://voxsol.app`, the only origin the production Privy app accepts.
- **Search engines** are asked not to index the site until sign-ups open.

To check a deployment, run the HTTP smoke test against it. It only reads:

```bash
pnpm smoke https://voxsol.app
```

To rehearse on mainnet, with your own Helius and Jupiter keys in the environment: sends and swaps up to the passkey for a public wallet, and the whole AI allowance (setup, a payment, a swap, Stop, the fee money home and Move home) on a copy of mainnet. It signs and sends nothing:

```bash
pnpm rehearse
```

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

One test fixture, `packages/allowance/test/fixtures/swig.so`, is a third-party binary licensed under the GNU AGPL-3.0, with its own notice in [`packages/allowance/test/fixtures/README.md`](packages/allowance/test/fixtures/README.md).
