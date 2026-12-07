# `@voxsol/solana/jupiter`

The server-side client for Jupiter's Swap API V2 (`https://api.jup.ag/swap/v2`). It asks for quotes, hands signed swaps to Jupiter to land, and fetches raw Metis instructions for the AI allowance. It never holds or uses a key that can sign.

Everything here was checked against Jupiter's developer docs on 7 Dec 2026 (links below). The response shapes in `test/jupiter/fixtures.ts` are written from those docs and still need one live confirmation: run `JUPITER_API_KEY=... pnpm --filter @voxsol/solana jupiter:shape` (add `JUPITER_SHAPE_TAKER=<throwaway wallet>` for a built transaction). It prints field names and types only.

## Use

```ts
import { createJupiterClient, createRateLimiter, systemClock } from '@voxsol/solana/jupiter';

// One limiter per server instance, shared by every call that uses the key (Price V3 too).
const limiter = createRateLimiter({ clock: systemClock });
const jupiter = createJupiterClient({ transport: fetch, apiKey, clock: systemClock, limiter });
```

- **Server only.** `package.json` maps `@voxsol/solana/jupiter` to nothing under the `browser` condition, so a client component that imports it fails to build, and `createJupiterClient` throws where a `document` exists.
- **The key** travels in the `x-api-key` header, never in a URL.
- **Errors** are `JupiterError` with a fixed `code` (see `JUPITER_ERROR_CODES`). Messages carry our own words only: never a body, a field name or Jupiter's error text. Shape errors name zod's issue code and a masked path, such as `* (depth 1): invalid_type`.
- **Amounts** are bigints in base units. No amount ever passes through a JavaScript number.
- **Only beta tokens** (`TOKENS` in `@voxsol/intents`). Any other mint in a request, or as the input, output or fee mint of a response, is refused (`mint_not_allowed`). Intermediate hops of a route are not checked: an ordinary multi-hop route passes through other tokens, and the browser check's simulation confirms that only the two beta balances change.

## Endpoints

| Call        | Method and path | VoxSol sends                                                                                                                              | VoxSol reads                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `order()`   | `GET /order`    | `inputMint`, `outputMint`, `amount`, `taker`. Nothing else.                                                                               | `inputMint`, `outputMint`, `inAmount`, `outAmount`, `otherAmountThreshold`, `swapMode`, `slippageBps`, `routePlan[].swapInfo.label`, `referralAccount`, `feeMint`, `feeBps`, `platformFee`, `signatureFeePayer`, `gasless`, `router`, `mode`, `transactionVersion`, `transaction`, `lastValidBlockHeight`, `requestId`, `taker`, `maker`, `expireAt`, `errorCode` |
| `execute()` | `POST /execute` | JSON `{ signedTransaction, requestId }`                                                                                                   | HTTP status, `status`, `code`, `signature`, `slot`, `totalInputAmount`, `totalOutputAmount`, `inputAmountResult`, `outputAmountResult`. Never `error`.                                                                                                                                                                                                            |
| `build()`   | `GET /build`    | `inputMint`, `outputMint`, `amount`, `taker`; optional `slippageBps` (0 to 10,000 or `rtse`), `maxAccounts` (1 to 64), `wrapAndUnwrapSol` | the same pair and amounts, `computeBudgetInstructions`, `setupInstructions`, `swapInstruction`, `cleanupInstruction`, `otherInstructions`, `tipInstruction` (must be absent), `addressesByLookupTableAddress`, `transactionVersion`, `blockhashWithMetadata`                                                                                                      |

Never sent, on purpose: `referralAccount`, `referralFee`, `platformFeeBps`, `feeAccount` (no VoxSol fee), `payer` (no server fee payer), `tipAmount`, priority fee and router options (they switch `/order` to "manual" mode and narrow routing), and the transaction-version options (v0 is the default and every wallet signs it).

Docs: [order](https://developers.jup.ag/docs/api-reference/swap/order.md), [execute](https://developers.jup.ag/docs/api-reference/swap/execute.md), [build](https://developers.jup.ag/docs/api-reference/swap/build.md), [order and execute](https://developers.jup.ag/docs/swap/order-and-execute.md), [gasless](https://developers.jup.ag/docs/swap/advanced/gasless.md), [rate limits](https://developers.jup.ag/docs/portal/rate-limits.md), [RFQ quoting](https://developers.jup.ag/docs/swap/routing/rfq/v1/quoting.md).

## The swap lifecycle (main wallet)

PLAN.md section 3, "Swaps": `/order`, simulate, preview, passkey, browser check, sign, `/execute`, read back.

| Step                    | Where                | What happens                                                                                                                                                                                                                                                                                     | What the user has approved                                           |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| 1. Intent               | server               | The model returns a typed `SwapIntent`; code resolves the tokens and the exact input in base units.                                                                                                                                                                                              | Nothing yet.                                                         |
| 2. Order                | server               | `order()` calls `/order` once (through the limiter) and returns `{ facts, transaction }`. `facts` holds the pair, exact input, quoted output, guaranteed minimum (`output.minimum`), Jupiter's routing fee, the router, the engine label, who pays the network fee, every signer and the expiry. | Nothing.                                                             |
| 3. Simulate and preview | server, then browser | The transaction is simulated; the preview is built from the simulation and `facts` (the minimum, the routing fee, "Jupiter Ultra"), never from model text.                                                                                                                                       | Nothing.                                                             |
| 4. Approve              | browser              | The user hears and sees the preview and approves with the passkey.                                                                                                                                                                                                                               | This exact transaction: this input, at least this minimum, this fee. |
| 5. Check and sign       | browser              | The browser check decodes and re-simulates the same bytes on its own RPC, then the wallet signs, only if there is time left (below).                                                                                                                                                             | The signature covers exactly the approved message.                   |
| 6. Execute              | server               | `execute({ order, signedTransaction })` checks the signed message is byte for byte the order's, then posts it once.                                                                                                                                                                              | Nothing new.                                                         |
| 7. Read back            | server               | On `landed`, read the balance changes from the landed transaction itself and record them.                                                                                                                                                                                                        |                                                                      |

### Timing

- **RFQ (`router: "jupiterz"`)**: `expireAt` is the market maker's expiry. A JupiterZ quote lives 55 seconds, and Jupiter forwards the signed swap to the maker only while 20 seconds remain, so the user has about 35 seconds from the quote. `msLeftOnQuote(facts.expiry, now)` gives the time left.
- **Aggregator routes (`metis`, `dflow`, `okx`)**: `lastValidBlockHeight` is the hard expiry: once the chain passes that height, the transaction can never land. `blocksLeft(facts.expiry, currentBlockHeight)` gives the blocks left; the browser, which holds an RPC connection, turns blocks into time.
- **Sign with at least 15 seconds left** (`MIN_SIGNING_MARGIN_MS`), otherwise re-quote under the rule below. Verifying the passkey before step 2 keeps Privy's 2-minute MFA window open for the signature.

### The re-quote rule (PLAN.md section 2, "What you approve is what gets signed")

If the quote expires, or has under 15 seconds left, before the user signs:

1. Fetch a new order. Nothing from the old one was signed, so it simply lapses.
2. Simulate the new transaction and run the browser check against what the user heard.
3. Sign without asking again only if the new `output.minimum` is at least the minimum the user approved, and the input, pair, fee payer and routing fee are no worse. Otherwise say the new number and ask for approval again.

Never re-quote after `execute()` was called for an order until that order's outcome is final (next section).

## Execute outcomes

`execute()` throws only before anything is sent (`transaction_mismatch`, `not_signed`, `transaction_unreadable`, `already_submitted`). After that, every answer, or no answer, is an `ExecuteOutcome`:

| `kind`     | When                                                                                                                                                                                                                                        | Final?                | What the caller does                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `landed`   | HTTP 200, `status: "Success"`, `code: 0`, a signature (the expected one when the taker pays the fee)                                                                                                                                        | yes                   | Read the result back from the landed transaction; `amounts` are Jupiter's parse of it.                     |
| `failed`   | Codes `-1` (order not found or expired), `-2`, `-3`, `-1002`, `-2002` (invalid transaction), `-1003` (not fully signed), `-1004` (invalid block height), `-1005` and `-2003` (expired), `-2004` (the market maker refused at last look)     | yes                   | Nothing landed. Re-quote if the user still wants the swap.                                                 |
| `unknown`  | Codes `-1000`, `-2000` (failed to land), `-1001`, `-2001` (unknown error), any unlisted code, HTTP 5xx (its body may carry a `signature`), a body we can't read, a `Success` that contradicts itself, a timeout (60 s) or a network failure | no                    | Find out on chain (below). Do not re-quote until then.                                                     |
| `not_sent` | HTTP 429, 401 or 403: the API gateway refused before `/execute` saw the request                                                                                                                                                             | yes, nothing was sent | The order may be executed again with the same signed bytes after `retryAtMs`, if the quote still has time. |

### Why a swap can't land twice

- The client never retries `/execute`, and refuses a second `execute()` for a request ID it has already handed over (per server instance), unless the gateway refused it unsent.
- What the user signed is one message. Solana processes a given message at most once while its blockhash is valid, and never after, so sending the same signed bytes again cannot land a second swap.
- A second swap needs a new order and a new signature. The rule above forbids a new order until the first one is final.

### Finding out what happened to an `unknown` outcome

`outcome.lookup` holds the taker, the taker's own signature, the transaction ID when known, `lastValidBlockHeight` and `expiresAtMs`.

1. **The transaction ID is known** (`lookup.transactionId`: the taker paid the fee, or Jupiter returned a signature): poll `getSignatureStatuses([id], { searchTransactionHistory: true })`. Found with no error: landed. Found with an error: failed on chain (fees were paid, nothing swapped).
2. **The ID is unknown** (gasless and RFQ orders, where Jupiter's sponsor or the market maker pays the fee and signs at `/execute`): list the taker's recent transactions with `getSignaturesForAddress(taker)` and fetch each until one carries `lookup.takerSignature` among its signatures.
3. **Not found**: keep looking until the chain's block height passes `lookup.lastValidBlockHeight` (or, on an RFQ order without one, until well after `expiresAtMs`; the blockhash still bounds it). Then the transaction can never land: the outcome is final, and a new order may be fetched.

Use `finalized` commitment for the final answer (PLAN.md section 4).

## Fees

VoxSol takes no fee and refuses any order that says an integrator fee is taken: a non-empty `referralAccount` is `integrator_fee`, and a total rate (`feeBps`) above Jupiter's platform rate (`platformFee.feeBps`) on an order that isn't gasless is `unexplained_fee`.

Jupiter's own routing fee is shown in every preview: `facts.routingFee` gives its mint, amount (`platformFee.amount`), platform rate and total rate. Per the docs, it is 0 bps between stablecoins and 2 bps between SOL and a stablecoin. On a gasless order the total rate also pays back the gas Jupiter sponsored; the API gives no amount for that part, so the preview should state the rate, and the simulation shows what actually arrives.

## Rate limits

- The Free plan allows 1 request a second (60 a minute, over a 60-second sliding window), per organisation, shared by Swap, Price and Tokens calls. `/execute` has its own bucket (50 a second on Free) and costs no credits, so it is not limited here.
- A 429 carries `x-ratelimit-reset` (the Unix second when a slot frees); the docs don't mention `Retry-After`. The client honours `Retry-After` if present, then `x-ratelimit-reset`, then waits one second, never more than 60. It pauses the shared limiter until then and throws `rate_limited` with `retryAtMs`; it does not retry by itself.
- A successful answer whose `x-ratelimit-remaining` is 0 or below pauses the limiter until `x-ratelimit-reset`.
- The limiter lives in one server instance. Instances don't share it, so a 429 is the backstop.

## `/build` (the AI allowance, a later week)

`build()` returns Metis instructions, lookup tables and a blockhash, checked against the request: same beta mints, exact input, v0, and no tip instruction (`tip_present`). Its engine label is "Metis". `/build` charges no Jupiter fee, and the transaction goes out through our own RPC, never `/execute`.
