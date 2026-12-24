# `@voxsol/solana/jupiter`

The server-side client for Jupiter's Swap API V2 (`https://api.jup.ag/swap/v2`). It asks for quotes, hands signed swaps to Jupiter to land, and fetches raw Metis instructions for the AI allowance. It never holds or uses a key that can sign.

Everything here was checked against Jupiter's developer docs on 7 Dec 2026 (links below). The response shapes in `test/jupiter/fixtures.ts` are written from those docs and still need one live confirmation: run `JUPITER_API_KEY=... pnpm --filter @voxsol/solana jupiter:shape`. Add `JUPITER_SHAPE_TAKER=<throwaway wallet>` for a built transaction, and `JUPITER_SHAPE_PAIR` and `JUPITER_SHAPE_AMOUNT` (base units) for other paths: gasless needs a taker with under 0.01 SOL and about USD 10, such as `USDC-SOL` and `10000000`. It prints field names, types and yes/no relations between fields (total against platform rate, which mint the fee is in, whether the fee amount is the input or output times the rate, whether the output is before or after the fee, which signer slot is whose and whether any is filled), never a value or a map's keys.

## Use

```ts
import { createJupiterClient, createRateLimiter, systemClock } from '@voxsol/solana/jupiter';

// One limiter per server process, shared by every Jupiter caller in it (Price V3 too).
const limiter = createRateLimiter({ clock: systemClock });
const jupiter = createJupiterClient({ transport: fetch, apiKey, clock: systemClock, limiter });

// claim: the proposal's status moving to "executing" in one conditional database update.
const outcome = await jupiter.execute({ order, signedTransaction, claim });
```

- **Server only.** `package.json` maps `@voxsol/solana/jupiter` to nothing under the `browser` condition, so a client component that imports it fails to build, and `createJupiterClient` throws where a `document` exists.
- **The browser's entry** is `@voxsol/solana/jupiter/timing`: `OrderExpiry`, `MIN_SIGNING_MARGIN_MS`, `msLeftOnQuote` and `blocksLeft`. It imports nothing, so no key, transport or server code can come with it.
- **The key** travels in the `x-api-key` header, never in a URL.
- **Errors** are `JupiterError` with a fixed `code` (see `JUPITER_ERROR_CODES`). Messages carry our own words only: never a body, a field name or Jupiter's error text. Shape errors name zod's issue code and a masked path, such as `* (depth 1): invalid_type`.
- **Amounts** are bigints in base units. No amount ever passes through a JavaScript number.
- **Only beta tokens** (`TOKENS` in `@voxsol/intents`). Any other mint in a request, or as the input, output or fee mint of a response, is refused (`mint_not_allowed`). Intermediate hops of a route are not checked: an ordinary multi-hop route passes through other tokens, and the browser check's simulation confirms that only the two beta balances change.

## Endpoints

| Call        | Method and path | VoxSol sends                                                                                                                                           | VoxSol reads                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `order()`   | `GET /order`    | `inputMint`, `outputMint`, `amount`, `taker`, and `excludeRouters=dflow,okx`. Nothing else.                                                            | `inputMint`, `outputMint`, `inAmount`, `outAmount`, `otherAmountThreshold`, `swapMode`, `slippageBps`, `routePlan[].swapInfo.label`, `referralAccount`, `feeMint`, `feeBps`, `platformFee`, `signatureFeePayer`, `gasless`, `router`, `mode`, `transactionVersion`, `transaction`, `lastValidBlockHeight`, `requestId`, `taker`, `maker`, `expireAt`, `errorCode` |
| `execute()` | `POST /execute` | JSON `{ signedTransaction, requestId }`                                                                                                                | HTTP status, `status`, `code`, `signature`, `slot`, `totalInputAmount`, `totalOutputAmount`, `inputAmountResult`, `outputAmountResult`. Never `error`.                                                                                                                                                                                                            |
| `build()`   | `GET /build`    | `inputMint`, `outputMint`, `amount`, `taker`; optional `slippageBps` (0 to 300 or `rtse`), `maxAccounts` (1 to 64), `wrapAndUnwrapSol`, `excludeDexes` | the same pair and amounts, `computeBudgetInstructions`, `setupInstructions`, `swapInstruction`, `cleanupInstruction`, `otherInstructions`, `tipInstruction` (must be absent), `addressesByLookupTableAddress`, `transactionVersion`, `blockhashWithMetadata`                                                                                                      |

Never sent, on purpose: `referralAccount`, `referralFee`, `platformFeeBps`, `feeAccount` (no VoxSol fee), `payer` (no server fee payer), `tipAmount`, priority fee options, and the transaction-version options (v0 is the default and every wallet signs it).

Docs: [order](https://developers.jup.ag/docs/api-reference/swap/order.md), [execute](https://developers.jup.ag/docs/api-reference/swap/execute.md), [build](https://developers.jup.ag/docs/api-reference/swap/build.md), [order and execute](https://developers.jup.ag/docs/swap/order-and-execute.md), [gasless](https://developers.jup.ag/docs/swap/advanced/gasless.md), [rate limits](https://developers.jup.ag/docs/portal/rate-limits.md), [RFQ quoting](https://developers.jup.ag/docs/swap/routing/rfq/v1/quoting.md).

## The swap lifecycle (main wallet)

PLAN.md section 3, "Swaps": `/order`, simulate, preview, passkey, browser check, sign, `/execute`, read back.

| Step                    | Where                | What happens                                                                                                                                                                                                                                                                                      | What the user has approved                                           |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1. Intent               | server               | The model returns a typed `SwapIntent`; code resolves the tokens and the exact input in base units.                                                                                                                                                                                               | Nothing yet.                                                         |
| 2. Order                | server               | `order()` calls `/order` once (through the limiter) and returns `{ facts, transaction }`. `facts` holds the pair, exact input, quoted output, guaranteed minimum (`output.minimum`), Jupiter's routing fee, the router, the engine label, who pays each network fee, every signer and the expiry. | Nothing.                                                             |
| 3. Simulate and preview | server, then browser | The transaction is simulated; the preview is built from the simulation and `facts` (the minimum, the routing fee, "Jupiter Ultra"), never from model text.                                                                                                                                        | Nothing.                                                             |
| 4. Approve              | browser              | The user hears and sees the preview and approves with the passkey.                                                                                                                                                                                                                                | This exact transaction: this input, at least this minimum, this fee. |
| 5. Check and sign       | browser              | The browser check decodes and re-simulates the same bytes on its own RPC, then the wallet signs, only if there is time left (below).                                                                                                                                                              | The signature covers exactly the approved message.                   |
| 6. Execute              | server               | `execute({ order, signedTransaction, claim })` checks the signed message is byte for byte the order's, claims the order in shared storage, then posts it once.                                                                                                                                    | Nothing new.                                                         |
| 7. Read back            | server               | On `landed`, read the balance changes from the landed transaction itself and record them.                                                                                                                                                                                                         |                                                                      |

### Timing

- **RFQ (`router: "jupiterz"`)**: `expireAt` is the market maker's expiry. A JupiterZ quote lives 55 seconds, and Jupiter forwards the signed swap to the maker only while 20 seconds remain, so the user has about 35 seconds from the quote. `msLeftOnQuote(facts.expiry, now)`, from `@voxsol/solana/jupiter/timing`, gives the time left.
- **Aggregator routes (`metis`, `dflow`, `okx`)**: `lastValidBlockHeight` is the hard expiry: once the chain passes that height, the transaction can never land. `blocksLeft(facts.expiry, currentBlockHeight)` gives the blocks left; the browser, which holds an RPC connection, turns blocks into time.
- **Sign with at least 15 seconds left** (`MIN_SIGNING_MARGIN_MS`), otherwise re-quote under the rule below. Verifying the passkey before step 2 keeps Privy's 2-minute MFA window open for the signature.

### The re-quote rule (PLAN.md section 2, "What you approve is what gets signed")

If the quote expires, or has under 15 seconds left, before the user signs:

1. Fetch a new order. Nothing from the old one was signed, so it simply lapses.
2. Simulate the new transaction and run the browser check against what the user heard.
3. Sign without asking again only if the new `output.minimum` is at least the minimum the user approved, and the input, pair, fee payer and routing fee are no worse. Otherwise say the new number and ask for approval again.

**A new order for the same swap may be requested only once the previous order is known final**: it landed; or it failed with `-1005` and the caller has confirmed on chain that its blockhash is no longer valid; or a lookup (below) proved its blockhash expired without it landing. An `unknown` outcome is never final, whatever its reason.

## Execute outcomes

`execute({ order, signedTransaction, claim })` takes the `Order` from `order()`, or an `ExecutableOrder` rebuilt from what a server stored (the request ID, the taker, the expiry and the transaction): the swap routes keep the request ID with each issued transaction and find it by the signed message's hash. It throws only before anything is sent (`transaction_mismatch`, `not_signed`, `transaction_unreadable`, `claim_failed`). After that, every answer, or no answer, is an `ExecuteOutcome`: `landed`, `failed` or `unknown`.

The client does not verify the taker's signature itself: the browser-side `confirmSignedTransaction` in `@voxsol/solana` compares the signed transaction with the one the browser check approved before it is sent here.

### The claim

`claim` is required. It records, atomically and in storage every server instance shares (the swap proposal's status in the database: "approved" to "executing" in one conditional update), that this request ID is being handed to `/execute`. Exactly one call per request ID may answer `'claimed'`; every later one answers `'already_claimed'`.

- `execute()` claims in this process's memory first (a second line only), then calls `claim`, then posts. Nothing is posted unless `claim` answered `'claimed'`.
- `'already_claimed'` (from memory or from `claim`) returns `{ kind: 'unknown', reason: 'already_claimed' }` with the lookup, and sends nothing: another call, maybe on another instance, already handed the order over.
- If `claim` throws, answers anything else, or doesn't answer within `CLAIM_TIMEOUT_MS` (5 seconds, on the injected clock), `execute()` throws `claim_failed` and sends nothing.
- The claim is never released. To try again after any outcome, the caller fetches a new order under the rule above.

### Every `/execute` code

Codes from [the error code table](https://developers.jup.ag/docs/swap/order-and-execute.md#execute-error-codes) and [the API reference](https://developers.jup.ag/docs/api-reference/swap/execute.md), read on 7 Dec 2026. An answer is final only where the docs make it certain that the transaction never landed and never will. Where they name a problem but not whether the transaction was already forwarded, it is `unknown`.

| Answer                                                              | Docs say                                                                                                                                                                                                                                                       | Outcome                                        | Why                                                                                                                                                                                                              |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP 200, `status: "Success"`, `code: 0`, a signature               | "0 = success", "Transaction confirmed"                                                                                                                                                                                                                         | `landed`                                       | If the taker pays the fee, the signature must be the taker's own; otherwise `unknown` (`inconsistent`).                                                                                                          |
| `-1005`                                                             | "Transaction expired before it landed (its blockhash expired, usually because it was signed too late)"                                                                                                                                                         | `failed` (`expired`), with the lookup          | Final only on Jupiter's word: before a new order, the caller confirms that `lookup.recentBlockhash` is no longer valid (or the chain is past `lookup.lastValidBlockHeight`).                                     |
| `-1`                                                                | "Missing cached order (requestId not found or expired)"                                                                                                                                                                                                        | `unknown` (`order_not_found`)                  | Can mean the order was already used, by another instance or an earlier call.                                                                                                                                     |
| `-2`, `-3`                                                          | "Invalid signed transaction", "Invalid message bytes"                                                                                                                                                                                                          | `unknown` (`invalid_transaction`)              | The docs don't say whether these bytes were forwarded before.                                                                                                                                                    |
| `-1000`, `-2000`                                                    | "Failed to land" (aggregator, RFQ)                                                                                                                                                                                                                             | `unknown` (`failed_to_land`)                   | It was sent; it can still land until its blockhash expires.                                                                                                                                                      |
| `-1001`, `-2001`                                                    | "Unknown error"                                                                                                                                                                                                                                                | `unknown` (`unknown_error`)                    |                                                                                                                                                                                                                  |
| `-1002`, `-2002`                                                    | "Invalid transaction", "Invalid payload"                                                                                                                                                                                                                       | `unknown` (`invalid_transaction`)              | Not stated as never sent.                                                                                                                                                                                        |
| `-1003`                                                             | "Transaction not fully signed"                                                                                                                                                                                                                                 | `unknown` (`not_fully_signed`)                 | Not stated as never sent.                                                                                                                                                                                        |
| `-1004`                                                             | "Invalid block height"                                                                                                                                                                                                                                         | `unknown` (`invalid_block_height`)             | Not stated as never sent.                                                                                                                                                                                        |
| `-2003`                                                             | "Quote expired" (RFQ)                                                                                                                                                                                                                                          | `unknown` (`quote_expired`)                    | The docs don't say the program enforces the quote expiry; only the blockhash is certain.                                                                                                                         |
| `-2004`                                                             | "Swap rejected" (RFQ)                                                                                                                                                                                                                                          | `unknown` (`rejected_by_market_maker`)         | Not stated as never landed.                                                                                                                                                                                      |
| any other code, or none                                             |                                                                                                                                                                                                                                                                | `unknown` (`unrecognised_code`)                |                                                                                                                                                                                                                  |
| HTTP 5xx                                                            | 500 body may carry `signature`                                                                                                                                                                                                                                 | `unknown` (`server_error`)                     | A returned signature is kept as a lead for the lookup.                                                                                                                                                           |
| a body that isn't the documented shape; a timeout (60 s); no answer |                                                                                                                                                                                                                                                                | `unknown` (`unreadable`, `timeout`, `network`) |                                                                                                                                                                                                                  |
| HTTP 429, 401, 403                                                  | 401: an invalid or unknown key. 403: the key lacks permission, or a firewall rule blocked the request. 429: a rate limit, of the plan ("[API Gateway] Too many requests") or a firewall rule ([responses](https://developers.jup.ag/docs/portal/responses.md)) | `unknown` (`rate_limited`, `unauthorized`)     | The docs say what each status means, not that `/execute` never saw the request; treating them as unknown is our caution. The claim is held, so nothing resends; the reason lets the caller ask the user to wait. |

### Why a swap can't land twice

- The shared claim lets exactly one call, on any instance, post a given order. The client never retries `/execute`.
- What the user signed is one message. Solana processes a given message at most once while its blockhash is valid, and never after.
- A second swap needs a new order and a new signature, and a new order may be fetched only once the old one is final.

### Finding out what happened to an `unknown` outcome

`outcome.lookup` holds the taker, the taker's own signature, the transaction ID when known (`transactionId`), the message's `recentBlockhash`, Jupiter's `lastValidBlockHeight` (aggregator routes) and `expiresAtMs` (RFQ). Read everything at `finalized` commitment (PLAN.md section 4).

1. **Wait until the transaction can no longer land.** Poll until the finalized block height (`getBlockHeight({ commitment: 'finalized' })`) is above `lookup.lastValidBlockHeight`. Without one (RFQ orders), poll `isBlockhashValid(lookup.recentBlockhash, { commitment: 'finalized' })` until it answers false. The RFQ `expiresAtMs` alone proves nothing.
2. **Then look for it once, at `finalized`.**
   - With `lookup.transactionId` (the taker paid the fee, or Jupiter returned a signature): `getSignatureStatuses([id], { searchTransactionHistory: true })`.
   - Without it (gasless and RFQ orders, where Jupiter's sponsor or the market maker pays the fee and signs at `/execute`): `getSignaturesForAddress(taker, { commitment: 'finalized' })` back to the order's time, then `getTransaction` on each until one carries `lookup.takerSignature` among its signatures.
3. **Decide.** Found without an error: landed. Found with an error: failed on chain (fees were paid, nothing swapped). Not found: it never landed and never will. Each of these is final; only now may a new order be fetched.

The lookup may also run while waiting, to show "landed" sooner, but "not found" counts only after step 1.

## What may be logged

`OrderFacts`, `Order` and `ExecuteOutcome` carry the wallet address, signatures and amounts, so none of them goes into a log line. Log `describeOrder(facts)` and `describeOutcome(outcome)` instead: fixed words and documented codes only, such as `order metis ultra fee_payer=taker gasless=false signers=taker fee=amount` and `unknown failed_to_land (-1000)`. A `JupiterError`'s message is safe to log as it is.

## Fees

VoxSol takes no fee and refuses any order that says an integrator fee is taken: a non-empty `referralAccount` is `integrator_fee`. The docs say the total rate (`feeBps`) is the platform fee plus "additional charges, such as gasless support cost recoup" (their example: 5 bps plus 7 of recoup). So a total above the platform rate is accepted only when `networkFees.gasless` is true (otherwise `unexplained_fee`), and it is bounded twice:

- **The recoup bound**: the extra is a recoup of what Jupiter's gas sponsor pays (a market maker's costs are not recouped), so the sponsor must pay at least one of the fees. When the fee is in SOL and the sponsor's lamports are all stated, the extra rate, valued on the SOL side of the swap, may be at most `MAX_RECOUP_MULTIPLE` (2) times those lamports; more is plainly not a recoup (`unexplained_fee`). This bound scales with the order, so SOL's price doesn't move it.
- **`MAX_TOTAL_FEE_BPS`, 2,500 bps**: an outer sanity limit on any total, whoever pays (`fee_too_high`), and the only bound on a fee in a stablecoin or with unstated lamports. The costliest ordinary gasless order is the smallest (about USD 10) that creates a token account: 2,039,280 lamports of rent plus up to about 110,000 of fees, about 2.15 bps for each US dollar of SOL's price. 2,500 bps refuses no such order until SOL passes about USD 1,160, some sixteen times its 1 Dec price of USD 73.

Jupiter's own fee is shown in every preview, from `facts.routingFee`:

- `mint` and `symbol`: the one mint the fee is collected in, always the swap's input or output.
- `platform`: Jupiter's platform fee exactly as stated, `{ bps, amount }`. Per the docs it is 0 bps between stablecoins and 2 bps between SOL and a stablecoin.
- `total`: what the user bears, a union the caller must branch on. `{ kind: 'amount', bps, amount }` when the total rate equals the platform rate (the amount is the platform amount). Otherwise `{ kind: 'rate_only', bps }`: the docs don't say whether a rate applies to the input or the output, before or after the fee, so the preview states the rate (such as "0.07%") and has no number to misread; the simulation shows what actually arrives.
- `null` only when no rate applies. A nonzero rate with an amount of 0, a rate with no amount, a platform rate above the total, or a fee in a third mint is `fee_unreadable`.

Rates are exact decimal strings (`"2"`, `"2.5"`): the docs type them as "number", so a fractional rate is read rather than refused, and no rate becomes a float in money arithmetic.

## Network fees and signers

`facts.networkFees` says who pays what, from the response's `*FeePayer` and `*FeeLamports` fields: `signature` (the base fee, paid by the transaction's first signer), `priority` (priority fees and tips) and `rent` (accounts the transaction creates, such as the output token account), each with its payer's role, address and Jupiter's estimate in lamports. `gasless` is true only when someone other than the taker pays both the signature and the priority fee; on a JupiterZ route the taker can still pay the rent, and `rent` says so.

Every signer must be the taker, Jupiter's gas sponsor, or, on a JupiterZ route only, the market maker (`maker`, or the `signatureFeePayer` the docs name as the maker there). A signer nobody can identify, or a `maker` on any other route, is `unexpected_signer`. A payer the response names for a nonzero (or unstated) amount must sign the transaction; one named for 0 lamports pays nothing and needn't sign (a JupiterZ order whose output token account already exists), but must still be someone the docs identify. The response's fee payer and `gasless` must match the transaction; otherwise `response_mismatch`.

## Slippage

Jupiter's estimator sets the slippage on `/order`. An order whose guaranteed minimum is more than `MAX_SLIPPAGE_BPS` (300 bps, 3%) below the quoted output is refused (`slippage_too_high`), computed in integers. `/build` accepts a fixed slippage only up to the same cap. Left out, Jupiter takes 50 bps, whatever the pair: more than the browser allows between USDC and USDT, so the allowance always names its own (`apps/web/src/features/allowance/spend/route-ask.ts`).

## Rate limits

- The Free plan allows 1 request a second (60 a minute, over a 60-second sliding window), per organisation, shared by Swap, Price and Tokens calls. `/execute` has its own bucket (50 a second on Free) and costs no credits, so it is not limited here.
- A 429 carries `x-ratelimit-reset` (the Unix second when a slot frees); the docs don't mention `Retry-After`. The client honours `Retry-After` if present, then `x-ratelimit-reset`, then waits one second, never more than 60. It pauses the shared limiter until then and throws `rate_limited` with `retryAtMs`; it does not retry by itself.
- A successful answer whose `x-ratelimit-remaining` is 0 or below pauses the limiter until `x-ratelimit-reset`, also capped at 60 seconds, so a bogus header can't stall every caller.
- **One limiter instance must be shared by every Jupiter caller in a server process**: every Jupiter client, and the portfolio's Price V3 calls, which use the same key and the same bucket. Pass it as `limiter`; a client given none makes its own, which then spaces only its own calls.
- **The limit across server instances is not enforced.** Each instance keeps its own limiter, so several busy instances can together exceed 1 request a second; Jupiter's 429 is then the backstop.

## Open questions for a live call

The shapes came from the docs, and five things about real orders turned out otherwise when the first ones were read on 11 Dec 2026: `platformFee` has no `amount`; Dflow wins about a quarter of small swaps, so it and OKX are left out of the auction; routes pass through exchanges newer than any table of them; shared routes name another event authority; and the stated minimum is before the fee. Each is handled where it arises. These still need a real response (`jupiter:shape`) or a real swap on a throwaway wallet.

- The format of `expireAt` (Unix seconds, milliseconds or ISO 8601), and whether JupiterZ orders carry `lastValidBlockHeight`.
- Whether `outAmount` is before or after the fee when the fee is in the output mint.
- Whether `referralAccount` is absent or `""` without a referral.
- Whether a 429 carries `Retry-After`.
- On JupiterZ: the signer order, whether `maker` equals `signatureFeePayer`, whether any slot is filled before `/execute`, and whether a fill through Metis (`rfq_v2`) adds a maker signer.
- **Whether a JupiterZ fee can appear only in the fill instruction and not in the order response.** The docs say the RFQ fee is "contained in the message both taker and maker sign" (the fill's `fee_bps` and `integrator_fee_bps`), and this client reads only the response; a fee there that the response leaves out would go unreported. Needs a live call; until then the browser check's simulation is what shows the real output.
- How long `/execute` takes, what a repeated `requestId` returns, and what a transaction that landed but failed on chain returns.

## `/build` (the AI allowance, a later week)

`build()` returns Metis instructions, lookup tables and a blockhash, checked against the request: same beta mints, exact input, v0, a route the browser's check can read, and no tip instruction (`tip_present`). Its minimum is the route's own floor, not the one Jupiter states: Jupiter rounds that up where its program rounds down, and the check compares to the unit. Its engine label is "Metis". `/build` charges no Jupiter fee, and the transaction goes out through our own RPC, never `/execute`.
