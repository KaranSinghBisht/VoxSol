# Send to a contact

PLAN.md section 3, "Send to a contact": a saved contact from the signed address book, a token and an amount, planned by VoxSol's server, checked and previewed in the browser on its own RPC connection, approved with the passkey, and followed until the chain decides. No model is called anywhere in this flow.

## Where things are

| Path                                     | What it is                                                                                                                                                           |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract.ts`                            | The six routes' request and response shapes and their fixed error codes                                                                                              |
| `server/`                                | The server steps (`planSend`, `listOpenSends`, `reissueSend`, `submitSend`, `sendStatus`, `cancelSend`), each over `server/deps.ts`, and `toResponse` for the routes |
| `send-resume.ts`, `signed-memory.ts`     | Picking a send up after a reload or in another tab, and the signatures this browser made, kept in local storage                                                      |
| `approval.ts`                            | The approval the browser checks against: built only from the user's input, the verified book, the registry and the session wallet                                    |
| `rate-bands.ts`                          | The bands compiled into the bundle for an amount typed in rupees or dollars                                                                                          |
| `send-controller.ts` and the `send-*.ts` | The browser's state machine (states in `send-state.ts`); after a signature, `send-follow.ts` decides from the browser's own RPC                                      |
| `send-slot.ts`                           | Where the signed-in view keeps one wallet's controller, above the section switch                                                                                     |
| `../approval/`                           | The approval sheet and "Hear it", for any action a passkey approves                                                                                                  |

## Amounts in rupees or dollars

The server's price could otherwise decide how much leaves, and the preview's "about" figure, priced the same way, would agree with it. So:

- An amount in rupees or dollars is allowed only for USDC and USDT. SOL is sent by its own amount only, in the form and in a command ("Mummy ko 500 rupaye ka SOL bhejo" asks for the amount in SOL); the server refuses it too (`token_amount_required`).
- The browser converts it itself, with the server's prices only after they pass bands compiled into the bundle: one USDC or USDT between $0.98 and $1.02, and ₹80 to ₹105 to the dollar (92.50 on 1 Dec 2026). Outside either, it refuses with its own reason.
- The sheet shows what was typed and the rate beside the exact token amount, and says the rupee values are the server's estimates.

**Follow-up that lifts the limit:** read a price on chain over the browser's own RPC (an oracle account, or a pool's reserves), so a rupee amount of SOL can be converted without trusting the server's price.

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
- In the live controller too, no second signature is made for a proposal while a signature this browser made for it lacks a "never" verdict: Approve follows the earlier one instead, and a signature that comes back after another tab signed the same proposal is never posted.
- The server refuses a new plan (`send_in_flight`) while one of the user's sends is submitted and not yet final or failed.

## For the route lane

What the routes must get right, from the security reviews (7 Dec 2026):

- Add `GET /api/sends` (`listOpenSends`), and wire `openSends` in `server/deps.ts` to `listOpenProposals` from `@voxsol/db`, each row read with `readStoredSend`. Plan now calls it first.
- Claim, cancel, finalize and fail serialize on the proposal's row (`select ... for update` inside the transaction) and every time comes from the database's clock (`voxsol.clock()`), never the caller's. The `@voxsol/db` functions named in `server/deps.ts` do both; `recordIssuedTransaction` locks the same row and counts on its own counter row, so the 20-limit holds at any isolation level.
- `sendTransaction` answers `rejected` only for a single attempt that failed preflight. A node's "already processed" counts as `accepted`. After an unclear attempt (a timeout, a 5xx, a dropped connection), never retry on another provider: answer `unknown` and let `sendStatus` settle it.
- Signature status and the finalized block height come from the same provider, and the status response's context slot must be at or past the slot of that height: otherwise answer `chain_unavailable` rather than decide.
- A signature is `finalized` only when its `confirmationStatus` is `finalized`; `processed` and `confirmed` are `pending`.
- Map `DbError` codes: `conflict` from `recordIssuedTransaction` (the 21st transaction, or a repeated hash) is `reissue_limit`; `invalid_transition` and `proposal_expired` there are `not_pending` and `expired`. At repeatable read or above, a raced 21st fails to serialize (`database_error`): answer `unavailable`, and the browser starts again.
- Wire `server/deps.ts` to `@voxsol/db` with the functions its comments name, and answer with `toResponse`.

## Owner's test script (about 20 minutes, localhost, a throwaway wallet with a few rupees of SOL and USDC)

1. `pnpm dev`, sign in with your test account. Under Contacts, add "Test SOL" (a second throwaway wallet holding SOL) and "Test New" (a fresh wallet with no USDC).
2. **SOL by amount only.** Send: pick SOL. The unit menu offers only SOL. In the command box type "Test SOL ko 50 rupaye ka SOL bhejo": it asks for the amount in SOL. Send 0.001 SOL to Test SOL: the sheet shows the exact SOL, the fee and the estimate note; tap Hear it; approve with your passkey; "Sent, and final" appears only after the network confirms; Home shows the new balance at once.
3. **Rupees in USDC.** Send ₹10 in USDC to Test New: the sheet shows "You typed ₹10.00", "Rate used 1 USDC = ₹…", the exact USDC, the deposit sentence and row, and the freeze warning. Approve; check an explorer: Test New holds the USDC.
4. **Cancel.** Start a send and tap Cancel: "Cancelled. Nothing was sent." Start another, tap Approve, close the passkey prompt: the sheet stays with the reason, and has no Cancel while the prompt is open.
5. **Over the cap.** Command "Test New ko 10001 rupaye bhejo": the ₹10,000 cap refusal with the value.
6. **Switch away mid-send.** Approve a 0.001 SOL send and switch to Home at once; come back to Send: it still shows the send, which ends in "Sent, and final".
7. **Offline after Approve.** Approve a send and turn the network off right after the passkey: the screen never says "nothing was sent"; it says still confirming. Turn the network back on: it ends in sent, or after about two minutes in "didn't go through, nothing left your wallet".
8. **Slow passkey.** Open a sheet, tap Approve and wait more than a minute in the passkey prompt before finishing it: the screen says still confirming, then either sent or, after about two minutes, a fresh sheet to approve again. Check on an explorer that only one transfer left the wallet.
9. **Backgrounded.** Approve a 0.001 SOL send, then switch to another app (or lock the phone) for five minutes. Come back: it reads "Sent, and final" or "VoxSol couldn't confirm this send", never "nothing left your wallet".
10. **Reload mid-send.** Approve a 0.001 SOL send and reload the page while it says confirming. Open Send: it shows that send confirming, and it ends as in step 2. Reload again while it is still confirming and try to send another: "A send of yours is still on its way" (`send_in_flight`), and nothing else is planned.
11. **Reload while sending.** Approve a 0.001 SOL send and reload the page while it still says "Sending…". Open Send: it follows that send ("Sent, and final", or as in step 7), and never shows "You have a send waiting" or an approval sheet for it. Check on an explorer that only one transfer left the wallet.
12. **Waiting after a reload.** Open a sheet (don't approve) and reload. Open Send: "You have a send waiting: 0.001 SOL to Test SOL", with Review and Cancel and no form. Review: the sheet comes back after a fresh check. Open a second tab on Send: it shows the same waiting send. Cancel in one tab: "Cancelled. Nothing was sent." In a private window signed in to the same account, the waiting send shows as from another device, with Cancel only.
