# AI review, 14 December 2026

On 14 December 2026 we decided not to wait for an outside human review: there was no reviewer we could get before the grant's deadline. In its place, Codex CLI with OpenAI's `gpt-6.3-astra` (reasoning `xhigh`) reviewed commit `05db2e8` of `v2`. It worked read-only on a private copy of the repo with no secrets in it, in a sandbox that could not reach anything else on the machine. It looked at two areas, twice each:

- **What the wallet signs:** rows 1, 2, 3 and 5 of [What to try to break](../../THREAT_MODEL.md#what-to-try-to-break).
- **The AI allowance:** rows 8, 9, 11 and 12.

The first pass asked open questions. The second asked for a trace: for every check, the line that constrains each part of a transaction, and a new test for any part no test pinned yet. Claude checked every finding against the code.

## What it found

- **One finding, by design.** When the same send or swap is approved in two tabs at the same moment, each tab signs its own copy, and only one copy is ever posted. The passkey prompt must open inside the tap, so signing comes before the lock the tabs share; the second copy never leaves its tab. Row 5 of the threat model promised more than that and now says exactly this.
- **No defect** in either trace. 34 new tests in 13 files (`*.codex.test.ts`) pin parts the existing tests did not. All pass, and they run with the rest.

## What it is not

- **Not a person's review, and not a search for attacks.** In both areas Codex said it did not look for or build ways around the checks; OpenAI's safeguards for this account refuse that kind of work. The review shows that each check does what it says, and where; it does not show that nothing was missed.
- The allowance's last task, the at-most-once life of a payment request, came back as three tests (`claim-retry`, `follow-recovery`, `claim-recovery`) without its table.
- No real phone, Privy, Phantom or live network was used. Races on a real Postgres run only in CI.

Before this, every piece of the allowance landed after two Claude security reviews, and the send and swap checks after theirs (see [PROGRESS.md](../../../PROGRESS.md)). A person's review is still welcome: [SECURITY.md](../../../SECURITY.md).

## The reports

Codex's second-pass reports, as it wrote them; line numbers are at `05db2e8`.

- [checks.md](checks.md): the allowlist, the transaction frame, sends, swaps, signing and contacts.
- [allowance.md](allowance.md): the roles setup creates and what the device key can do with them, the allowance's check, every place the device key signs, Stop and the fee money, and the main wallet's transactions.
