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

### Follow-ups for the next pass

- Contact names: strip every non-letter, non-digit character before the address check (dots, underscores, slashes, commas and invisible marks still split an address), and confirm a match by decoding it to 32 bytes, so long real names stop being rejected.
- `networkFeeInr` accepts `null` and reads "network fee, price unavailable" instead of "no network fee".
- `@voxsol/spoken-preview` bundles what it uses from `@voxsol/intents` before it is published to npm.
