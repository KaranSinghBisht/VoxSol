# Send to a contact

PLAN.md section 3, "Send to a contact": a saved contact from the signed address book, a token and an amount, planned by VoxSol's server, checked and previewed in the browser on its own RPC connection, approved with the passkey, and followed until the chain decides. No model is called anywhere in this flow.

## Where things are

| Path                                     | What it is                                                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract.ts`                            | The five routes' request and response shapes and their fixed error codes                                                                                                |
| `server/`                                | The server steps (`planSend`, `reissueSend`, `submitSend`, `sendStatus`, `cancelSend`), each over the dependencies in `server/deps.ts`, and `toResponse` for the routes |
| `approval.ts`                            | The approval the browser checks against: built only from the user's input, the verified book, the registry and the session wallet                                       |
| `rate-bands.ts`                          | The bands compiled into the bundle for an amount typed in rupees or dollars                                                                                             |
| `send-controller.ts` and the `send-*.ts` | The browser's state machine (states in `send-state.ts`); after a signature, `send-follow.ts` decides from the browser's own RPC                                         |
| `send-slot.ts`                           | Where the signed-in view keeps one wallet's controller, above the section switch                                                                                        |
| `../approval/`                           | The approval sheet and "Hear it", for any action a passkey approves                                                                                                     |

## Amounts in rupees or dollars

The server's price could otherwise decide how much leaves, and the preview's "about" figure, priced the same way, would agree with it. So:

- An amount in rupees or dollars is allowed only for USDC and USDT. SOL is sent by its own amount only, in the form and in a command ("Mummy ko 500 rupaye ka SOL bhejo" asks for the amount in SOL); the server refuses it too (`token_amount_required`).
- The browser converts it itself, with the server's prices only after they pass bands compiled into the bundle: one USDC or USDT between $0.98 and $1.02, and ₹80 to ₹105 to the dollar (92.50 on 1 Dec 2026). Outside either, it refuses with its own reason.
- The sheet shows what was typed and the rate beside the exact token amount, and says the rupee values are the server's estimates.

**Follow-up that lifts the limit:** read a price on chain over the browser's own RPC (an oracle account, or a pool's reserves), so a rupee amount of SOL can be converted without trusting the server's price.

## After a signature

Once the wallet has signed, only the browser's own RPC decides the outcome:

- "Sent, and final" needs the signature finalized without error there. The server's "finalized" alone shows as "VoxSol's server says it is final, confirming".
- "Nothing left your wallet", or a new tap for a fresh copy, needs the signature not found with history searched and the finalized height past the bound recorded at the check: the newest blockhash's last valid height on the browser's RPC plus 75 blocks for the two RPCs disagreeing. A server that states a longer life than that is refused before signing.
- Until then the screen says "still confirming", whatever the server says. A signed transaction the server never received is posted again twice, then the proposal is cancelled as a fence, and the chain still decides.

## For the route lane

What the routes must get right, from the security review (7 Dec 2026):

- Claim, cancel, finalize and fail serialize on the proposal's row (`select ... for update` inside the transaction) and every time comes from the database's clock (`voxsol.clock()`), never the caller's. The `@voxsol/db` functions named in `server/deps.ts` do both; `recordIssuedTransaction` locks the same row.
- `sendTransaction` answers `rejected` only for a single attempt that failed preflight. A node's "already processed" counts as `accepted`. After an unclear attempt (a timeout, a 5xx, a dropped connection), never retry on another provider: answer `unknown` and let `sendStatus` settle it.
- Signature status and the finalized block height come from the same provider, and the status response's context slot must be at or past the slot of that height: otherwise answer `chain_unavailable` rather than decide.
- A signature is `finalized` only when its `confirmationStatus` is `finalized`; `processed` and `confirmed` are `pending`.
- Map `DbError` codes: `conflict` from `recordIssuedTransaction` (the 21st transaction, or a repeated hash) is `reissue_limit`; `invalid_transition` and `proposal_expired` there are `not_pending` and `expired`.
- Wire `server/deps.ts` to `@voxsol/db` with the functions its comments name, and answer with `toResponse`.

## Owner's test script (about 10 minutes, localhost, a throwaway wallet with a few rupees of SOL and USDC)

1. `pnpm dev`, sign in with your test account. Under Contacts, add "Test SOL" (a second throwaway wallet holding SOL) and "Test New" (a fresh wallet with no USDC).
2. **SOL by amount only.** Send: pick SOL. The unit menu offers only SOL. In the command box type "Test SOL ko 50 rupaye ka SOL bhejo": it asks for the amount in SOL. Send 0.001 SOL to Test SOL: the sheet shows the exact SOL, the fee and the estimate note; tap Hear it; approve with your passkey; "Sent, and final" appears only after the network confirms; Home shows the new balance at once.
3. **Rupees in USDC.** Send ₹10 in USDC to Test New: the sheet shows "You typed ₹10.00", "Rate used 1 USDC = ₹…", the exact USDC, the deposit sentence and row, and the freeze warning. Approve; check an explorer: Test New holds the USDC.
4. **Cancel.** Start a send and tap Cancel: "Cancelled. Nothing was sent." Start another, tap Approve, close the passkey prompt: the sheet stays with the reason, and has no Cancel while the prompt is open.
5. **Over the cap.** Command "Test New ko 10001 rupaye bhejo": the ₹10,000 cap refusal with the value.
6. **Switch away mid-send.** Approve a 0.001 SOL send and switch to Home at once; come back to Send: it still shows the send, which ends in "Sent, and final".
7. **Offline after Approve.** Approve a send and turn the network off right after the passkey: the screen never says "nothing was sent"; it says still confirming. Turn the network back on: it ends in sent, or after about two minutes in "didn't go through, nothing left your wallet".
8. **Slow passkey.** Open a sheet, tap Approve and wait more than a minute in the passkey prompt before finishing it: the screen says still confirming, then either sent or, after about two minutes, a fresh sheet to approve again. Check on an explorer that only one transfer left the wallet.
