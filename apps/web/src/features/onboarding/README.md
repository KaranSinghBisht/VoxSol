# First use

Before anything else, a new user confirms three things (18 or older; the Terms; the privacy notice, each with its version) and signs them with their passkey as the `first_use` message from `@voxsol/solana/message`. `contract.ts` is the API: `GET /api/me` says whether first use is `required` or `done`, and `POST /api/onboarding` stores the signed statement.

**The screen is a courtesy, not a control.** The first-use screen only shows when `/api/me` says `required`, and anyone can skip it by calling the API directly. Every server route that needs first use, sends and swaps included, must check for a stored statement itself and refuse with `onboarding_required` (403) without one. The browser never treats the screen as having enforced anything.

Signing needs a passkey or an authenticator app enrolled (`features/signing`): without one the screen shows the safety checklist that enrolls one right below it.
