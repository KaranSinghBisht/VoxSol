# Security policy

VoxSol is a self-custody wallet. If you find a way to move funds, bypass a limit, or reach someone else's data, we want to hear about it first.

## Report a vulnerability privately

**Do not open a public issue, pull request or discussion for a vulnerability.**

Report it in one of these ways:

- **GitHub:** open a private report from this repository's [Security tab](https://github.com/KaranSinghBisht/VoxSol/security/advisories/new) ("Report a vulnerability").
- **Email:** support@voxsol.app.

Please include what you found, the steps to reproduce it, and the impact you expect. A proof of concept helps.

While testing, use your own accounts and wallets only. Do not access other people's data or funds, and do not run tests that could degrade the service for others.

## What happens next

We will acknowledge your report, keep you updated while we fix the issue, and credit you once it is fixed, if you would like that.

## Scope

- The code in this repository and the app at voxsol.app.
- v1 (tag `v1-hackathon`) is archived and out of scope.
- Issues in third-party services we use (such as Privy, Jupiter, Swig or Helius) should go to those projects. If one affects VoxSol users, please tell us too.

## Checks in CI

Every push runs these, and a failure stops the build:

- `pnpm audit --prod --audit-level=high` fails on any high or critical advisory in a production dependency, except the ones listed under `audit.ignore` in `pnpm-workspace.yaml`. Each is explained below.
- `pnpm smoke` runs after the production build. It starts `next start` and checks that every HTML page, including the 404 for a path with a file extension, carries a Content-Security-Policy whose nonce is on every `<script>` tag. It also checks that unknown `/api` paths answer in JSON, that the API refuses requests without a token and is never cached, and that public files are served as they are.

## Advisories

### GHSA-mrhx-c7xc-m3w5: zod, high (accepted: not reachable)

zod before 4.6.6 can run out of memory validating an oversized array against a schema with no length limit. VoxSol's own validation uses zod 4.6.7. The old copies, zod 3.22.4 and 3.25.76, come only from Privy's WalletConnect and Ethereum code. Every path `pnpm why zod` lists for them runs through `@privy-io/react-auth > @walletconnect/ethereum-provider > @reown/appkit`, then through AppKit's wallet package, viem, ox, abitype or Coinbase's `@coinbase/cdp-sdk`.

Evidence, checked on 3 Dec 2026 with Privy 3.52.1:

1. The production build ships neither copy. The server build's source maps name no module from a zod 3 folder: every viem, ox and abitype module in them is the copy built against zod 4.6.7. No server or browser chunk contains zod 3's own strings, such as `"ZodEffects"` or "in conjunction with custom error map".
2. The code that would use them is off. `apps/web/src/features/auth/privy-config.ts` turns off outside wallets and WalletConnect, and gives users no Ethereum wallet.

So `pnpm-workspace.yaml` ignores this advisory by its ID. Re-check on every Privy upgrade: remove the ignore, run `pnpm audit --prod` and `pnpm why zod`, then run `pnpm build` and confirm that both of these print nothing:

```sh
grep -rlE 'zod(@|%40)3\.' apps/web/.next
grep -rlF 'in conjunction with custom error map' apps/web/.next
```

### GHSA-37g9-w4hg-h9qr: ws, high (fixed)

viem 2.57.17, in Privy's Ethereum code, pins ws 8.21.0. An override in `pnpm-workspace.yaml` moves every ws 8 copy to 8.23.1. WalletConnect's ws 7.5.14 already has the backported fix. Remove the override once viem ships ws 8.23.0 or later.

## Known gaps in the Content-Security-Policy

`apps/web/src/proxy.ts` gives every page a fresh nonce Content-Security-Policy. It skips `/api`, `/_next/static`, `/_next/image` and `/_vercel` on purpose:

- API routes answer in JSON only. `apps/web/src/app/api/[[...rest]]/route.ts` answers every unknown `/api` path with a JSON 404, so none of them renders an HTML page.
- Running the proxy for build assets would add a call to every request for a script, style or image. A CSP header on a script response would also become the policy of any Worker started from that file, which could break Privy or Next.js.

So a request for a missing file under `/_next/static/`, or a missing path under `/_vercel/`, gets an HTML 404 page with no CSP (seen with `next start`). That page has no injection sink:

- Its body renders no text from the request.
- The path appears only inside the inline React Server Components data. Next.js writes that with `JSON.stringify` and then escapes `<`, `>`, `&`, U+2028 and U+2029. Before that, the URL parser has already turned `<`, `>` and `"` into `%3C`, `%3E` and `%22`.
- Tested on 3 Dec 2026 with `/_vercel/"><script>alert(1)</script>` and `/_next/static/'><svg/onload=alert(1)>`, sent both raw and percent-encoded: no tag reached the HTML.
- The fixed security headers from `next.config.ts` still apply, including `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff`.
