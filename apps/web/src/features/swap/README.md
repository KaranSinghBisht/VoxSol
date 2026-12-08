# Swaps from the main wallet

PLAN.md section 3, "Swaps": market buy and sell between the beta tokens (SOL, USDC, USDT) from the user's main wallet. VoxSol's server asks Jupiter's `/order` for a quote with the wallet as taker and no integrator fee, checks it, and stores it; the browser builds the approval from the user's own input, bounds the quoted minimum with SOL's price read on chain over its own RPC, checks the transaction on its own RPC, previews and reads it out; the passkey approves; the server hands the signed transaction to `/execute` once; only the browser's own RPC decides what happened. "Jupiter Ultra" is named on the sheet, as its license requires. No model is called in this flow.

## Where things are

| Path                                                   | What it is                                                                                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `contract.ts`                                          | The six routes' shapes and fixed error codes                                                                                 |
| `server/`                                              | The steps (`planSwap`, `requoteSwap`, `submitSwap`, `swapStatus`, `listOpenSwaps`, `cancelSwap`) over `server/deps.ts`       |
| `server/order.ts`, `server/check.ts`                   | Jupiter's order held to the app's rules, then the browser's own check run on the server                                      |
| `server/find-landed.ts`, `server/status.ts`            | Settling a submitted swap from the chain, by the wallet's signature                                                          |
| `server/db-store.ts`, `server/swap-routes.ts`          | The store over `@voxsol/db`, and the routes over the route kit (`src/server/README.md`)                                      |
| `bounds.ts`, `rate-bound.ts`                           | The compiled bounds: the 3% fee bound, the fee and deposit ceilings, the rate tolerance; the browser's own bound on the rate |
| `../chain/sol-usd-oracle.ts`, `../chain/swap-reads.ts` | Pyth's SOL/USD account, pinned and parsed; the reads that find a swap by its signature                                       |
| `approval.ts`, `prepare-swap.ts`                       | The approval from the user's input, and everything the browser checks before offering the sheet                              |
| `swap-controller.ts` and the `swap-*.ts`               | The browser's state machine (states in `swap-state.ts`); after a signature, `swap-verdict.ts` decides from its own RPC       |
| `landed.ts`                                            | Reading a landed swap back from the transaction: its signatures, its ID, both legs and the fee the wallet paid               |
| `swap-memory.ts`                                       | The signatures this browser made for swaps, with who paid the fee, in local storage                                          |

## What the user approves is what gets signed

- **The approval is built in the browser** (`approval.ts`): the pair and the exact input from the user's choice (a rupee or dollar amount only for USDC or USDT, converted under the compiled bands sends use), the session's wallet, and compiled ceilings for network fees (0.001 SOL) and the user's own account deposits (two token accounts). Two figures come from the quote, each bounded first: the minimum must pass the rate bound (below), and Jupiter's total routing fee must be at most 3% (`fee_too_high`, with the figure). The server's pair and amount are only compared.
- **The check** (`@voxsol/solana/verify`) then binds Jupiter's own on-chain floor, read at its most pessimistic, to that minimum, holds the input to the approved amount, the route's fee to the shown rate, and simulates on the browser's RPC. The fee payer is read from the transaction and must be the one the server stated.
- **Signing time**: a quote is replaced after 40 seconds, or 15 seconds before an RFQ quote's own expiry, whichever comes first; Approve on an older one fetches a fresh one instead.
- **The re-quote rule** (`worseThan`): a fresh quote is checked from scratch. It replaces the sheet quietly only when its minimum is no lower, its fee rate no higher, the input the same, and the wallet doesn't newly pay the fee; otherwise the sheet says so and holds Approve for a moment: a new tap.

## The browser's own bound on the rate

Every price the server gives is its own word, and a hostile server could quote a poor rate through a pool it controls. The browser reads SOL's dollar price itself, from Pyth's sponsored SOL/USD feed account on mainnet, over its own RPC:

- **Pinned** (checked 8 Dec 2026 against https://docs.pyth.network/pro/sponsored-feeds#solana, https://docs.pyth.network/pro/contract-addresses#solana and Pyth's `pyth_solana_receiver_sdk/src/price_update.rs`, and read once from PublicNode): account `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`, owner the Pyth Solana Receiver `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`, the PriceUpdateV2 layout (134 bytes, discriminator `22f123639d7ef4cd`, write authority the account itself, verification level Full), feed `ef0d8b6f...b56d`, exponent -8. Anything else is refused.
- **Fail closed**: older than 250 slots by the chain's own slots (the feed's heartbeat is 60 seconds), a confidence wider than 1% of the price (Pyth names no number; it was 0.02% when read), or a price outside SOL's compiled band. With no usable reading, no swap involving SOL is offered.
- **The bound** (`rate-bound.ts`): the input valued at the low end of price plus or minus confidence, the minimum at the high end; USDC and USDT at one dollar. The minimum's value must be within 5% of the input's (3% between USDC and USDT), which holds Jupiter's slippage cap, its fee and a gasless recovery inside the 3% fee bound, and a stablecoin inside its 2% band. Outside it: "This quote gives you much less than SOL's price on the Solana network says it should".

## Order kinds, and how each is followed

The kind is read from the transaction itself (its fee payer, its route or fill), never from the server's word.

| Order                                                              | Fee payer         | Transaction ID known when signing | How it is followed                                                                                                                                                                                             | "Nothing left your wallet" possible |
| ------------------------------------------------------------------ | ----------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Metis route, wallet pays                                           | the wallet        | yes: the wallet's signature       | Sends' rules unchanged (`features/send/send-follow-view.ts`)                                                                                                                                                   | yes, with sends' proof              |
| Metis route, gasless                                               | Jupiter's sponsor | no                                | Among the wallet's own finalized transactions, the one carrying the wallet's signature (the server's named ID read first, as a lead); found: swapped or failed; past the bound and not found: couldn't confirm | no                                  |
| JupiterZ (RFQ) fill                                                | the market maker  | no                                | As gasless                                                                                                                                                                                                     | no                                  |
| JupiterZ fill the wallet pays for                                  | the wallet        | yes                               | As the first row                                                                                                                                                                                               | yes                                 |
| Dflow or OKX router                                                |                   |                                   | Refused at plan, `order_unsupported`: the check knows none of their programs                                                                                                                                   |                                     |
| Any signer or payer nobody can identify, an RFQ maker off JupiterZ |                   |                                   | Refused at plan by the Jupiter client (`unexpected_signer`), `order_unsupported`                                                                                                                               |                                     |

Why no "nothing left your wallet" when someone else pays: proving a transaction never landed needs a "not found" the RPC's history can vouch for. For the wallet's own signature that is `getSignatureStatuses` with history searched, measured on PublicNode (10,000 blocks, `features/chain/endpoints.ts`). For a transaction whose ID the browser doesn't know, the proof would be the wallet's address history (`getSignaturesForAddress`), whose window on PublicNode has not been measured. So such a swap ends in "swapped", "failed" or "VoxSol couldn't confirm this swap", which asks the user to check their balance first, and its proposal never gets a second signature from this browser. The server, on Helius's archive, settles it either way (below). Measuring that window is what would lift this.

## After the signature

- The signature, its life bound (the newest blockhash's last valid height on the browser's RPC plus 75 blocks), whether the wallet pays, and the first conclusive verdict are kept in local storage. While a signature made here lacks a "never" verdict, no second signature is made for its proposal: Approve, a reload, Review and a second tab follow it instead.
- The submit, a status read and a post again each give up after 15 seconds; the server's answers only change the words on screen. A signed transaction the server never received is posted again twice, then the proposal is cancelled as a fence.
- Reload and a second tab: own unproven signature first, then a submitted swap (followed as not this browser's own: never "never"), then a pending one, offered for Review only if planned here with exactly that pair and amount, else Cancel only. The submit and memory run under the proposal's Web Lock, as sends do.

## The routes

| Route                              | Kit                                                         | What it does                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST /api/swaps`                  | write, screening `clear_only`, Idempotency-Key **required** | Plans a swap (`server/plan.ts`)                                                                                   |
| `GET /api/swaps`                   | read                                                        | The open swaps, then settles up to 2 submitted ones                                                               |
| `POST /api/swaps/{id}/transaction` | write, screening `clear_only`, no key                       | A fresh quote for the proposal's own pair and amount (`server/requote.ts`), at most 20 a proposal                 |
| `POST /api/swaps/{id}/submit`      | write, no screening, no key                                 | The signed transaction to `/execute`, with the database's claim as the client's shared claim (`server/submit.ts`) |
| `GET /api/swaps/{id}`              | read                                                        | Where it stands, settled from the chain (`server/status.ts`)                                                      |
| `POST /api/swaps/{id}/cancel`      | write, no screening, no key                                 | Calls off a pending swap                                                                                          |

Plan, in order: onboarded and the session's own wallet; no send or swap of the user's on its way (`action_in_flight`, checked again under the user's proposals lock in the saving transaction); the wallet screened; the input valued under the ₹10,000 cap (`over_cap`, with the value); the wallet holds the input and keeps the 0.005 SOL reserve (`sol_reserve`, with the most it can swap); `/order` held to Metis or JupiterZ, an identified fee payer and the 3% bound; the browser's check run on the server's RPC with the quoted minimum; the proposal, its `intent` and `simulation` entries and the issued transaction (message hash, the server's own life bound, fee, deposit, Jupiter's request ID and the quote's minimum: migration 0013) in one transaction.

Submit: the wallet's valid signature, a message hash this server issued for the proposal, 10 blocks of life left. `/execute`'s client checks the message, then claims through `claimProposal` (the approval entry, with the claimed quote's own minimum, and the signature entry, in the claim's transaction), and posts once. Whatever `/execute` answers, or if it never does, the swap stays submitted; the answer names the transaction's ID when Jupiter gave one, as a lead.

Settling (status, the list, the daily job): the finalized point first; the wallet's signature as an ID; then the wallet's finalized transactions since the proposal (Helius, from its archive; at most 4 pages and 20 full reads, else it waits); found: finalized, or failed with its slot. Not found: failed `expired_unlanded` only past the claimed transaction's bound, from a status answer not behind that point, with the search complete.

**Audit and ledger, per step**, each in the transaction that makes the change: plan writes `intent` and `simulation` (with the issued transaction's `messageHash`); re-quote writes `simulation` with each new issued transaction; the claim writes `approval` (the claimed quote's minimum) and `signature` (the wallet's); settling writes `outcome` (`finalized` with its slot, or `failed` with `transaction_failed` and its slot, or `expired_unlanded` and none) and the ledger entry, once: a landed swap's legs and the network fee the wallet actually paid read back from the transaction (tokens from the wallet's token accounts, SOL from its lamports and wrapped SOL, rent into its new accounts as its own SOL movement less what Jupiter's sponsor funded), under the transaction's ID; one that didn't swap with the approved legs, the fee it paid (0 if it never landed) and the wallet's signature as its key; cancel writes `outcome` `cancelled`. No new audit kind.

## One action in flight

`packages/db`: `createProposal` takes the user's proposals lock before anything else (expiring overdue proposals writes audit entries under the audit lock, which a claim takes after the proposals lock); `claimProposal` refuses (`action_in_flight`) while another of the user's proposals is submitted and unsettled; `actionInFlight` replaces `sendInFlight`. Race tests on a real Postgres: two claims of a user's send and swap at once (one claims, the other `action_in_flight`), and a create held on the proposals lock holding nothing of the audit chain.

## Before the owner's script

Everything `../send/README.md` lists (the database with migrations through 0013, identity tokens, a stored sanctions list, `HELIUS_API_KEY` and `JUPITER_API_KEY`).

## Owner's test script (about 20 minutes, localhost, a throwaway wallet with ₹300 of SOL and ₹200 of USDC)

1. `pnpm dev`, sign in with the test account, open Swap.
2. **USDC for SOL, wallet pays.** 1 USDC for SOL. The sheet shows "You give exactly 1 USDC", "You get at least", Jupiter's quote and routing fee, the network fee, "Swap through Jupiter Ultra" and the oracle line; Hear it reads the minimum. Approve: "Swapped, and final" only once the network confirms; an explorer shows one swap.
3. **SOL for USDC.** 0.005 SOL for USDC, as above. Then type "10 USDC ko SOL mein badlo" in the command box: the form fills; nothing starts until Check.
4. **Gasless.** Move SOL out until the wallet holds under 0.01 SOL, then swap 2 USDC for USDT: the sheet says the network fee is paid by Jupiter. Approve and watch it end in "Swapped, and final". Note the router and payer from the server log line `swap.executed`.
5. **Rupees.** "₹100 ka SOL kharido": the amount converts in USDC under the bands.
6. **Refusals.** 200 USDC (over the cap, with the value); SOL that would leave under 0.005 (the reserve, with the most you can swap); turn the network off before Check (nothing is offered).
7. **Slow passkey.** Open a sheet and wait 50 seconds before Approve: a fresh quote comes first; if it is worse, the sheet says so and asks for a new tap.
8. **Reload mid-swap.** Approve and reload at once: Swap follows that swap and ends as in step 2; a second tab shows the same; nothing asks for a second approval.
9. **Offline after Approve.** Approve, then go offline: it says still confirming, never "nothing left"; back online it ends in swapped, or for a gasless swap past its life "couldn't confirm". Check the balance and the explorer: one swap at most.

What the first real swaps must confirm (packages/solana/src/jupiter/README.md, "Open questions for a live call"): the expiry format and whether JupiterZ orders carry `lastValidBlockHeight`; whether a JupiterZ fee can appear only in the fill (the sheet's minimum is still bound on chain); the shape of a landed gasless transaction's balances (the ledger's read-back); `/execute`'s answer to a repeated request ID; and how often PublicNode's `getSignaturesForAddress` and `getTransaction` answer a page's requests.

## Follow-ups

- Measure PublicNode's `getSignaturesForAddress` history window; with it, a gasless or RFQ swap could be proven unlanded in the browser too.
- The portfolio's Price V3 calls don't go through the swap routes' Jupiter rate limiter yet (one per instance).
- Route-level tests through the kit for swaps, as sends have (`routes-*.test.ts`); today the steps, the store against a real migrated database (the daily job's test), and the smoke test cover them.
- A ledger entry for a market maker that funds the user's new account counts that rent in the SOL leg.
