# VoxSol

The Solana wallet you can talk to in Hindi, English or Hinglish, and safely hand to an AI.

**Bolo. Suno. Phir bhejo.** (Speak. Hear what will happen. Then send.)

> v2 is a rebuild from scratch, funded by the 2026 Solana Microgrant from MLH. The hackathon version (v1, Best Use of Solana at MLH Hacks for Hackers) lives at tag [`v1-hackathon`](https://github.com/KaranSinghBisht/VoxSol/tree/v1-hackathon).

## What v2 is

- Sign in with Google and get a self-custody Solana wallet, with your portfolio in rupees.
- Swap and send by voice, by typing, or from Claude through MCP.
- Before anything moves, VoxSol simulates the transaction and reads the result back in your language, in rupees. A passkey approves it.
- AI agents can only spend from an allowance whose limits the blockchain enforces.
- The model never produces addresses or raw transactions. It returns a typed intent, and code builds the transaction.

Status: the foundation is in place; the wallet features come next. See [PROGRESS.md](PROGRESS.md).

## Monorepo layout

| Path                      | What it is                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `apps/web`                | Next.js 16 app: a mobile-first PWA shell in English and Hindi, with a nonce-based Content-Security-Policy   |
| `packages/intents`        | zod schemas for the typed intents the model may return, and JSON Schemas for strict tool use                |
| `packages/spoken-preview` | Turns a simulated balance change into a sentence in Hindi or English, in rupees, for screens and for speech |
| `packages/solana`         | Placeholder for the Solana Kit helpers, the Jupiter client, the Swig adapter and the transaction checker    |

## Setup

You need Node 22 (see `.nvmrc`) and pnpm, which corepack provides at the version pinned in `package.json`.

```bash
corepack enable
pnpm install
cp apps/web/.env.example apps/web/.env.local   # nothing needs a value yet
pnpm --filter @voxsol/web dev
```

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
