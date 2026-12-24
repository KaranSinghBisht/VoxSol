# Send to a contact

PLAN.md section 3, "Send to a contact": a saved contact from the signed address book, a token and an amount, planned by VoxSol's server, checked and previewed in the browser on its own RPC connection, approved with the passkey, and followed until the chain decides. No model is called anywhere in this flow.

## Where things are

| Path                                     | What it is                                                                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `contract.ts`                            | The six routes' request and response shapes and their fixed error codes                                                             |
| `server/`                                | The server steps (`planSend`, `listOpenSends`, `reissueSend`, `submitSend`, `sendStatus`, `cancelSend`), each over `server/deps.ts` |
| `server/send-routes.ts`, `route-glue.ts` | The six routes over the route kit (`src/server/README.md`), and how a step's answer becomes the kit's                               |
| `server/db-store.ts`, `db-save.ts`       | The steps' store over `@voxsol/db`: every write in one transaction with its audit entry, the moves under the proposal's row lock    |
| `server/live-deps.ts`                    | Prices (the portfolio's sources), the server's RPC (`../chain/server/`, Helius) and the priority fee                                |
| `send-lock.ts`                           | The Web Locks API, so two tabs that signed one proposal take turns posting                                                          |
| `send-resume.ts`, `signed-memory.ts`     | Picking a send up after a reload or in another tab, and the signatures this browser made, kept in local storage                     |
| `approval.ts`                            | The approval the browser checks against: built only from the user's input, the verified book, the registry and the session wallet   |
| `rate-bands.ts`                          | The bands compiled into the bundle for an amount typed in rupees or dollars                                                         |
| `send-controller.ts` and the `send-*.ts` | The browser's state machine (states in `send-state.ts`); after a signature, `send-follow.ts` decides from the browser's own RPC     |
| `send-slot.ts`                           | Where the signed-in view keeps one wallet's controller, above the section switch                                                    |
| `../approval/`                           | The approval sheet and "Hear it", for any action a passkey approves (sends and swaps)                                               |

## Amounts in rupees or dollars

The server's price could otherwise decide how much leaves, and the preview's "about" figure, priced the same way, would agree with it. So:

- An amount in rupees or dollars is allowed only for USDC and USDT. SOL is sent by its own amount only, in the form and in a command ("Mummy ko 500 rupaye ka SOL bhejo" asks for the amount in SOL); the server refuses it too (`token_amount_required`).
- The browser converts it itself, with the server's prices only after they pass bands compiled into the bundle: one USDC or USDT between $0.98 and $1.02, and ₹80 to ₹105 to the dollar (92.50 on 1 Dec 2026). Outside either, it refuses with its own reason.
- The sheet shows what was typed and the rate beside the exact token amount, and says the rupee values are the server's estimates.

**Follow-up that lifts the limit:** read a price on chain over the browser's own RPC (an oracle account, or a pool's reserves), so a rupee amount of SOL can be converted without trusting the server's price.

## What the passkey signs

A transaction lands within 150 blocks of its blockhash or never, and a block took 218 ms on 11 Dec 2026: about 30 seconds in all, less than some people need to read the sheet and find their finger. So the passkey comes first. Tapping Approve opens it; once it has been given, the copy on the sheet is signed if it is under 10 seconds old (`SIGN_WITHIN_MS`), and otherwise a fresh one is fetched, checked from scratch against the same approval, and signed, as long as it shows and says exactly the same. If it doesn't, nothing is signed and the sheet says what changed, for a new tap. The wallet signs inside the window the passkey opened, so nobody is asked twice.

## After a signature

Once the wallet has signed, only the browser's own RPC decides the outcome. It starts reading the chain as soon as the signature exists, alongside the submit, and every route call while following gives up after 15 seconds:

- "Sent, and final" needs the signature finalized without error there. The server's "finalized" alone shows as "VoxSol's server says it is final, confirming". A landed but unfinalized signature is never treated as gone.
- "Nothing left your wallet", or a new tap for a fresh copy, needs all of this in one round of reads: the finalized height (read with its slot, `getEpochInfo`) past the bound recorded at the check; the signature not found with history searched, by the same node, in an answer whose context slot is at or past that height's; the height still within that node's history window past the bound (`RPC_HISTORY_BLOCKS` in `features/chain/endpoints.ts`: PublicNode 10,000 blocks, measured 7 Dec 2026; an endpoint with none stated gets none); and a signature this browser made (`signed-memory.ts`). The bound is the newest blockhash's last valid height, read from a node at least as far along as the check's simulation, plus 75 blocks as a margin. A server that states a longer life than that is refused before signing.
- The first conclusive reading settles the send and is remembered in local storage, so it stands after a reload even once the window has passed.
- Past the window with nothing conclusive, or for a signature this browser didn't make: "VoxSol couldn't confirm this send", asking the user to check their balance and activity before sending again. No fresh copy is offered and nothing says "nothing left".
- Until then the screen says "still confirming", whatever the server says. A signed transaction the server never received is posted again twice, then the proposal is cancelled as a fence, and the chain still decides.

## A reload, or another tab

- The section asks `GET /api/sends` each time it opens on the form, and picks one up in this order.
- First, an open send this browser signed whose signature has no "never" verdict: that signature is followed as its own, with its own bound, whatever the server reports (a reload while the post is on its way lists it as pending). No Review and no fresh copy until its own RPC proves the signature never landed; on "couldn't confirm", only Cancel, a fence that unlocks nothing.
- Then a submitted send: the signature the server names. It counts as this browser's own only if it is the one remembered here; otherwise it is followed with the claimed transaction's stored height and can end only in "the server reports sent" or "failed", in words that say this device didn't sign it, or in "couldn't confirm". No verdict is remembered for it.
- Then a pending send: "You have a send waiting". Review (only for a send this browser planned) fetches a fresh transaction and checks it from scratch against an approval built from the verified book's contact at that address, the send's token and its exact amount; Cancel calls it off. A send planned elsewhere, or made up by a hacked server, shows as waiting from another device, with Cancel only.
- In the live controller too, no second signature is made for a proposal while a signature this browser made for it lacks a "never" verdict (a "final" or "landed" verdict blocks too): Approve follows the earlier one instead, and a signature that comes back after another tab signed the same proposal is never posted.
- After signing, the check, the memory and the first post run holding the proposal's lock across this browser's tabs (`navigator.locks.request`, `send-lock.ts`), let go once the post answers: of two tabs that signed in the same moment, the second finds the first's signature and follows it, so only one posts. Where the browser has no Web Locks API, or refuses the request (a `SecurityError`), it runs at once without the lock, as before it: each tab still checks local storage first, and an honest server's claim sends only one.
- The "planned here" mark is written only once this browser's check of the plan passed, from the approval's own token, amount and recipient (the user's choice and the verified book), never the server's answer; a refused plan leaves no mark. Review is offered only while the server lists exactly those under the ID; any other facts show as a send from another device, with Cancel only. If the signature can't be written to local storage, the proposal's mark is dropped too (every mark, if even that write fails), so a reload never offers Review for a proposal this browser signed.
- A new send the server refuses because three of the user's actions already wait (`too_many_pending`) shows one that waits in its place (`offerWaiting`, `send-resume.ts`), so there is something to approve or cancel.
- The server refuses a new plan (`send_in_flight`) while one of the user's sends or swaps is submitted and not yet final or failed: when it reads the open sends (one the chain has already decided is settled there first, `stillInFlight`, since the page asks for a finished send's status only once and that request can be lost), and again under the user's proposals lock in the transaction that saves the proposal (`actionInFlight`), a lock the claim takes too, so a claim that lands while the plan runs refuses it. The claim itself refuses (`send_in_flight` from submit) while another of the user's actions is on its way: one action in flight per user (`../swap/README.md`).

## The routes

All six are written with the route kit (`src/server/README.md`): the Privy access token, the user's budget, the site's own `Origin` on a write, a JSON body checked by the contract's schema (at most 4 KiB), the path's `{id}` as a UUID, first use done, and a database. Until `DATABASE_URL` is set they answer 503 `not_configured`, which the screen shows as "sending is not available", and the note beside "Add money" stays true. Every error is one of the contract's fixed codes over the kit's own; `over_cap` carries `valueInr`, `sol_reserve` `maxSol` and `new_wallet_minimum` `minSol` beside the code (Solana refuses to open a wallet with less SOL than its rent, which the server reads from the chain); a 502 or 503 says when to come back.

| Route                              | Kit                                                         | What it does                                                                                                                          |
| ---------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sends`                  | write, screening `clear_only`, Idempotency-Key **required** | Plans a send (`server/plan.ts`); the answer is stored under the key in the transaction that stores the proposal                       |
| `GET /api/sends`                   | read                                                        | The open sends as read, then settles the submitted ones the chain has decided (at most 2 a call)                                      |
| `POST /api/sends/{id}/transaction` | write, screening `clear_only`, no key                       | A fresh transaction (`server/reissue.ts`): each call issues a distinct one by design, and a retry only takes one more of the 20       |
| `POST /api/sends/{id}/submit`      | write, no screening, no key                                 | The signed transaction (`server/submit.ts`): the database's claim lets exactly one submit send; a retry reports the send as it stands |
| `GET /api/sends/{id}`              | read                                                        | Where the send stands, settled from the chain (`server/status.ts`)                                                                    |
| `POST /api/sends/{id}/cancel`      | write, no screening, no key                                 | Calls off a pending send; twice answers the same                                                                                      |

The browser posts `{}` to `/transaction` and `/cancel`, and sends a fresh `Idempotency-Key` with each plan, asking once more with the same key when no answer came back at all (`send-api.ts`): if the first was stored, the server sends that proposal again rather than planning a second.

What the routes hold to, from the security reviews (7 Dec 2026):

- **Screening.** The wallet, the recipient, the token account it is paid into and that account's owner are screened through the kit's `call.screen`, whose rule for plan and reissue is `clear_only`; anything but clear refuses (`own_wallet_blocked`, `recipient_blocked`, `screening_unavailable`). The beta cap, the SOL reserve and the token policy are applied on the server as in the browser.
- **Open sends.** `openSends` is `listOpenProposals`, each row read with `readStoredSend`; plan refuses `send_in_flight` while one is submitted, and checks again with `sendInFlight` in the saving transaction.
- **The row lock and the database's clock.** Claim, cancel, finalize and fail each take the proposal's row lock first (`lockProposal`, `select ... for update`), and every time is the database's (`voxsol.clock()`). The claim is `claimProposal`: under the lock it approves a pending send (`proposal_expired` past its time) and claims it, so of two submits the second gets `already_claimed`, never `invalid_transition` (a race test on a real Postgres in `packages/db/test/integration`). Finalize and fail write only from submitted, so a send settled twice is written once. The steps' own clock is `databaseClock`, read once per request.
- **Sending.** `sendTransaction` goes to Helius once (`../chain/server/`), not tied to the request's signal, so a browser that leaves right after approving can't stop a send the claim committed. It is `rejected` only for a JSON-RPC -32002 carrying the simulation's error (a preflight refusal, never forwarded); "already processed" is `accepted`; anything else (a timeout, an HTTP error, a dropped connection, -32002 without a simulation) is `unknown`, never retried here or on another provider, and status settles it.
- **Settling.** Status and the finalized height come from the same provider; the finalized height is read with its slot (`getEpochInfo`), and a "not found" counts only from an answer whose context slot is at or past it, otherwise `chain_unavailable` and nothing is decided. A signature is final only at `confirmationStatus` `finalized`. Past 10,000 blocks after the last valid height (`STATUS_HISTORY_BLOCKS`), "not found" also needs the provider's archive (`getTransaction`, which Helius documents as complete from genesis) to have no such transaction.
- **Database refusals.** `recordIssuedTransaction`'s `conflict` (a 21st, or a repeated hash) is `reissue_limit`, `invalid_transition` is `not_pending`, `proposal_expired` is `expired`; a raced 21st that fails to serialize answers `unavailable`, and the browser starts again.
- **Answers.** The steps' results go through the kit (`route-glue.ts`), not `toResponse`: the kit makes every response (no-store, refusal logging, the idempotent answer), and it gained figures beside a code and Retry-After on a 502 for these routes.

**Audit and ledger, per step**, each in the transaction that makes the change: plan writes `intent` and `simulation` (with the issued transaction's `messageHash`) with the proposal and its first issued transaction; reissue writes `simulation` with each new issued transaction; the claim writes `approval`, `signature` and the ledger entry (status `submitted`) with the move to submitted; finalize writes `outcome` `finalized` with its slot and moves the ledger entry to finalized, in the transaction that marks the proposal final; fail writes `outcome` `failed` with its code and moves the ledger entry to failed: one that landed and failed keeps its fee and the slot it landed in, one that never landed (refused in preflight, or expired) records a fee of 0 and no slot (migration 0012), so Activity can say whether the network fee was paid; cancel writes `outcome` `cancelled`; an expiry writes `outcome` `expired` with it (`@voxsol/db`). No new kind or column was needed: the simulation entry's schema gained an optional `messageHash`.

**Settling without the browser.** A user may close the app right after approving. The send then settles at their next `GET /api/sends` or status call, and in the daily housekeeping run (`../jobs/README.md`: at most 25 a run, the longest waiting first), each by the status rule above. Nothing is failed without that proof.

## Before the owner's script

1. A database: `packages/db/README.md`, "Set up Supabase" and "Run migrations", with the certificate committed and `DATABASE_URL` set. Until then every send route answers `not_configured`.
2. Identity tokens on in Privy's dashboard (`../onboarding/server/README.md`, "Before first use can work"): without them first use can't complete, and every send route answers `onboarding_required`.
3. The sanctions refresh has stored a list (`../screening/README.md`): without one, screening can't say, and every plan is refused `screening_unavailable`.
4. `HELIUS_API_KEY` and `JUPITER_API_KEY` set, as production already has them.

## Owner's test script (about 20 minutes, localhost, a throwaway wallet with a few rupees of SOL and USDC)

1. `pnpm dev`, sign in with your test account. Under Contacts, add "Test SOL" (a second throwaway wallet holding SOL) and "Test New" (a fresh wallet with no USDC).
2. **SOL by amount only.** Send: pick SOL. The unit menu offers only SOL. In the command box type "Test SOL ko 50 rupaye ka SOL bhejo": it asks for the amount in SOL. Send 0.001 SOL to Test SOL: the sheet shows the exact SOL, the fee and the estimate note; tap Hear it; approve with your passkey; "Sent, and final" appears only after the network confirms; Home shows the new balance at once.
3. **Rupees in USDC.** Send ₹10 in USDC to Test New: the sheet shows "You typed ₹10.00", "Rate used 1 USDC = ₹…", the exact USDC, the deposit sentence and row, and the freeze warning. Approve; check an explorer: Test New holds the USDC.
4. **Cancel.** Start a send and tap Cancel: "Cancelled. Nothing was sent." Start another, tap Approve, close the passkey prompt: the sheet stays with the reason, and has no Cancel while the prompt is open (only while a fresh copy is fetched after the passkey, when nothing has been signed yet).
5. **Over the cap.** Command "Test New ko 10001 rupaye bhejo": the ₹10,000 cap refusal with the value.
6. **Switch away mid-send.** Approve a 0.001 SOL send and switch to Home at once; come back to Send: it still shows the send, which ends in "Sent, and final".
7. **Offline after Approve.** Approve a send and turn the network off right after the passkey: the screen never says "nothing was sent"; it says still confirming. Turn the network back on: it ends in sent, or after about two minutes in "didn't go through, nothing left your wallet".
8. **Slow passkey.** Open a sheet, tap Approve and wait more than a minute in the passkey prompt before finishing it: the screen says it is checking a fresh copy, then sends it, and no second passkey is asked for. Check on an explorer that only one transfer left the wallet.
9. **Backgrounded.** Approve a 0.001 SOL send, then switch to another app (or lock the phone) for five minutes. Come back: it reads "Sent, and final" or "VoxSol couldn't confirm this send", never "nothing left your wallet".
10. **Reload mid-send.** Approve a 0.001 SOL send and reload the page while it says confirming. Open Send: it shows that send confirming, and it ends as in step 2. Reload again while it is still confirming and try to send another: "A send of yours is still on its way" (`send_in_flight`), and nothing else is planned.
11. **Reload while sending.** Approve a 0.001 SOL send and reload the page while it still says "Sending…". Open Send: it follows that send ("Sent, and final", or as in step 7), and never shows "You have a send waiting" or an approval sheet for it. Check on an explorer that only one transfer left the wallet.
12. **Waiting after a reload.** Open a sheet (don't approve) and reload. Open Send: "You have a send waiting: 0.001 SOL to Test SOL", with Review and Cancel and no form. Review: the sheet comes back after a fresh check. Open a second tab on Send: it shows the same waiting send. Cancel in one tab: "Cancelled. Nothing was sent." In a private window signed in to the same account, the waiting send shows as from another device, with Cancel only.
