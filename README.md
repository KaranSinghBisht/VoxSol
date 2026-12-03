# VoxSol

The Solana wallet you can talk to in English, Hindi or Hinglish, and safely hand to an AI.

**Say it. Hear it. Then send.** In Hindi: **बोलो। सुनो। फिर भेजो।** (Bolo. Suno. Phir bhejo.)

> v2 is a rebuild from scratch, funded by the 2026 Solana Microgrant from MLH. The hackathon version (v1, Best Use of Solana at MLH Hacks for Hackers) lives at tag [`v1-hackathon`](https://github.com/KaranSinghBisht/VoxSol/tree/v1-hackathon).

## What v2 is

- Sign in with Google and get a self-custody Solana wallet, with your portfolio in rupees.
- Swap and send by voice, by typing, or from Claude through MCP.
- Before anything moves, VoxSol simulates the transaction and reads the result back in your language and your currency. A passkey approves it.
- AI agents can only spend from an allowance whose limits the blockchain enforces.
- The model never produces addresses or raw transactions. It returns a typed intent, and code builds the transaction.

Status: sign-in, account safety, the portfolio and the receive screen work; trading, voice and the AI allowance come next. See [PROGRESS.md](PROGRESS.md).

## Monorepo layout

| Path                      | What it is                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                | Next.js 16 app: a mobile-first PWA shell in English and Hindi, with a nonce-based Content-Security-Policy                                    |
| `packages/intents`        | zod schemas and strict tool-use JSON Schemas for the model's typed intents; amounts are exact decimal strings, resolved to base units        |
| `packages/spoken-preview` | Turns a simulated balance change (base units, recipient, fees) into Hindi or English: exact on screen, and "at most" or "at least" in speech |
| `packages/solana`         | Placeholder for the Solana Kit helpers, the Jupiter client, the Swig adapter and the transaction checker                                     |

## Run it locally

You need Node 22 (see `.nvmrc`) and pnpm, which corepack provides at the version pinned in `package.json`.

1. Install the dependencies:

   ```bash
   corepack enable
   pnpm install
   ```

2. Copy the environment template: `cp apps/web/.env.example apps/web/.env.local`
3. In `apps/web/.env.local`, set `NEXT_PUBLIC_PRIVY_APP_ID` to your app ID from the [Privy dashboard](https://dashboard.privy.io). The portfolio also needs `HELIUS_API_KEY` and `JUPITER_API_KEY`; without them it shows an error. `NEXT_PUBLIC_PRIVY_CLIENT_ID` is optional, and nothing else needs a value yet.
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

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
