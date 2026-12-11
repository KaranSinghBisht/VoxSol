# @voxsol/solana

VoxSol's Solana code on `@solana/kit` 8.6: the check the browser runs before every signature, and the builders for simple sends. It also holds the Jupiter client (`@voxsol/solana/jupiter`, server only), documented in [src/jupiter/README.md](src/jupiter/README.md); the Swig adapter comes later.

PLAN.md section 2, "The browser checks before it signs": before any signature, the app decodes the transaction and checks it on its own, so a hacked or wrong server cannot get a signature on something the user did not approve. The same code runs on the server, which builds the transaction and the first preview.

Everything here is plain TypeScript that runs in the browser and in Node 22, with no Node-only API. All RPC access goes through small interfaces the caller injects, so tests need no network. Amounts are `bigint` base units end to end. Token mints, symbols and decimals come only from `TOKENS` in `@voxsol/intents`.

## Entry points

Import a subpath, so the browser bundle holds only what it uses.

| Import                   | What it gives you                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@voxsol/solana/verify`  | `checkTransaction(wire, approval, { loadLookupTables, rpc })`: the whole check in one call. `confirmSignedTransaction(checked, signedWire)` after signing, and `canVerifySignatures()` to call at start-up. `validateApproval`, `verifySendOutcome`, `verifySwapOutcome`, and `toBalanceDiff`, which turns a passed check into the `@voxsol/spoken-preview` input |
| `@voxsol/solana/decode`  | `decodeTransaction(wire, loadLookupTables)`: a base64 legacy or v0 transaction as its fee payer, signers (and which have signed), accounts and instructions. `createLookupTableLoader(rpc)`                                                                                                                                                                       |
| `@voxsol/solana/check`   | `checkInstructions(decoded, 'send' \| 'swap')` (the allowlist and the compute budget), `checkSigners(decoded, { wallet, counterparties })`, the program addresses                                                                                                                                                                                                 |
| `@voxsol/solana/observe` | `observeTransaction(request, rpc)` and its pure core `observeChange`: what a simulation says changes for the user. `createObservationRpc(rpc)`, `userTokenAccountsOf(wallet)`, `associatedTokenAddress(owner, mint)`                                                                                                                                              |
| `@voxsol/solana/send`    | `buildSolTransfer(request)` and `buildTokenTransfer({ ...request, token })`: unsigned sends from the wallet. `checkRecipient`                                                                                                                                                                                                                                     |
| `@voxsol/solana/message` | `buildSignedMessage(message)`, `parseSignedMessage(bytes)` and `verifySignedMessage(bytes, signature, { kind, wallet })`: the address book change and the first-use statement a wallet signs, in Solana's off-chain message envelope; `addressBookText`, `addressBookHash`, `bookAfterChange` (below)                                                             |
| `@voxsol/solana`         | All of the above, for the server                                                                                                                                                                                                                                                                                                                                  |

Every step answers `{ ok: true, value }` or `{ ok: false, reason }`, with `reason` from `REFUSAL_REASONS` (below). Nothing throws for a bad transaction, and no refusal carries free text, an address or an RPC's message.

## How the app uses it

1. **The server builds the transaction.** A send comes from `buildSolTransfer` or `buildTokenTransfer`; a swap from Jupiter's `/order`. The server runs the same check to write the first preview.
2. **The browser checks it**, on its own RPC connection (a Helius secure RPC URL or a second provider, never VoxSol's server):

   ```ts
   import { createSolanaRpc } from '@solana/kit';
   import { createLookupTableLoader } from '@voxsol/solana/decode';
   import { createObservationRpc } from '@voxsol/solana/observe';
   import { checkTransaction, toBalanceDiff } from '@voxsol/solana/verify';

   const rpc = createSolanaRpc(browserRpcUrl);
   const checked = await checkTransaction(wire, approval, {
     loadLookupTables: createLookupTableLoader(rpc),
     rpc: createObservationRpc(rpc),
   });
   if (!checked.ok) return showRefusal(checked.reason); // a fixed code the UI translates
   const diff = toBalanceDiff(checked.value.observed, { kind: 'send', contact }, valueOf);
   ```

3. **The user hears and sees the preview** (`describeBalanceDiff(diff, lang, mode)`) and approves with the passkey.
4. **After signing, before sending**, `confirmSignedTransaction(checked.value, signedWire)` takes the object `checkTransaction` returned (nothing else is accepted) and confirms the signer returned the same message, the wallet's slot was empty when checked, only that slot changed, and it now holds the wallet's valid Ed25519 signature over the exact message bytes (WebCrypto, in browsers and Node 22).

The approval says what the user heard. A send: `{ kind: 'send', wallet, token, amount, recipient, maxNetworkFee, accountDeposit }`, where `recipient` comes from the signed address book and `accountDeposit` is 0 unless the recipient has no account for the token yet. A swap: `{ kind: 'swap', wallet, input: { token, maxAmount }, output: { token, minAmount }, maxFeesAndTips, maxAccountDeposit, maxRoutingFeeBps }`. Who else may sign a swap is never taken from the server: the check reads it from the transaction itself (see "Signers" below).

## The RPC calls a caller makes

All at `confirmed`, on the browser's own connection:

| When                                | Call                                                                                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A v0 transaction with lookup tables | `getMultipleAccounts(tables, { encoding: 'jsonParsed' })`, through Kit's `fetchAddressesForLookupTables`                                                                                                         |
| Before simulating                   | `getMultipleAccounts([wallet, ...every writable account], { encoding: 'base64' })`                                                                                                                               |
| The simulation                      | `simulateTransaction(wire, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, minContextSlot: <the slot of the read above>, accounts: { addresses: <the same list>, encoding: 'base64' } })` |
| Building a send (server)            | `getLatestBlockhash()`, and `getAccountInfo(recipient, { encoding: 'base64' })` so the builder knows what the recipient is                                                                                       |

Why these options: `sigVerify: false` because the user hasn't signed yet; `replaceRecentBlockhash: false` so the simulation runs the exact bytes that will be signed (an expired blockhash fails the check, which is right); `minContextSlot` so the simulation never runs on state older than the read; `accounts` returns the post-state of the requested addresses, and an RPC node accepts at most as many addresses as the transaction has accounts. Checked on 7 Dec 2026 against Agave's `RpcSimulateTransactionConfig` and `RpcSimulateTransactionResult` (`rpc-client-types`) and its `simulate_transaction` handler (`rpc/src/rpc.rs`), and against Kit 8.6's `SimulateTransactionApi` types.

Newer nodes also return `fee`, `preBalances`, `preTokenBalances` and `loadedAddresses`. When present, the check compares them with its own reads: other lookup-table addresses are `lookup_table_mismatch`; other starting balances of an account its answer rests on (the user's, or one the transaction opens) `state_changed` (it moved between the read and the simulation; try again); another fee `fee_mismatch`. A pool's balances aren't compared: nothing is worked out from them, and a busy pool's move several times a second, which refused most honest swaps until 11 Dec 2026. Helius's published spec doesn't list these fields, so the check works without them.

## What "changes for the user" means

`observeChange` reads the wallet and every account the transaction can write, before and after:

- **The user's accounts** are the wallet, the associated token accounts derived for every registry token, and any token account the wallet owns before or after. None come from a server.
- **Movements** are per mint: what leaves and what arrives, in base units, netted. Native SOL and wrapped SOL are one movement under the wrapped SOL mint, as `@voxsol/spoken-preview` expects, so wrapped SOL can't hide a SOL outflow.
- **The fee** is apart: 5,000 lamports per signature and the priority fee (price times limit, rounded up). The SOL movement excludes it.
- **Deposits** are apart: lamports moving into the user's own new token accounts, lamports refunded from closed ones, and token accounts opened for others (a recipient's).
- **An address that holds only lamports is not an account yet.** Anyone can work out a wallet's token addresses and send a few lamports to one that isn't open (under 0.001 SOL), and the token program then opens it all the same. Until 11 Dec 2026 that read as the user's account changing hands, or closing, and would have let a stranger block their swaps and sends (`isUnopened`, `test/unopened.test.ts`). The deposit counted is what the transaction itself put there. A swap that leaves SOL at one of those addresses without opening it, or adds SOL to an account the user already has, is refused: the SOL would still be theirs, but the preview would not mention it.
- **Authority changes**: the wallet assigned to another program or given data; a token account given a new owner, a new or larger delegate, a close authority, moved to another program, or given different Token-2022 extensions.
- **Closed accounts**: the user's accounts that existed before and are gone after.

## What is checked against the approval

**Send.** The contact's address is read on the browser's own RPC and must be a wallet: not a program, a token account, another program's account or an address off the Ed25519 curve (a program-derived address, even with nothing stored there yet). Exactly one transfer, of the approved token: a System transfer for SOL, or a `TransferChecked` with the registry's mint and decimals from the wallet's associated token account. It goes to the contact or to the contact's associated token account, which the check derives, for exactly the approved amount. At most one account creation, for that recipient, paid by the wallet. After simulating: exactly that amount leaves and arrives there; the only other SOL that leaves is the deposit for the recipient's new account, no more than the user heard; the wallet pays the fee, under the cap.

**Swap.** Before simulating, the route or fill is bound to the approval (see "Jupiter's on-chain floor and fee"), and everything around it must take its only honest shape: a System transfer from the wallet into its own wrapped SOL account (SOL in), and to nobody else; CloseAccount of the wallet's wrapped SOL account, to and by the wallet; SyncNative of that account; CreateIdempotent of the wallet's own account for the input or output token, paid by the wallet or the sponsor. The network fee the wallet pays stays under the fee-and-tip cap whichever way the swap goes. After simulating: at most the approved input leaves; at least the approved minimum arrives; when the input is SOL, input plus what is left of the cap is the limit; deposits into the user's own new accounts stay under their cap; a gasless sponsor may send SOL only to pay for the user's new accounts; no other token moves; and only wrapped SOL accounts may close (that is how a route unwraps SOL).

**Both.** Nothing the user controls gets a new owner, delegate or close authority. The SOL reserve: SOL the user spends other than the network fee and priority fee (transfers, wraps, account deposits) must leave at least 0.005 SOL in the wallet; the fee itself may come out of the reserve, up to the fee cap, so a wallet under the reserve can still move its tokens out.

## Refusal reasons

| Reason                       | Step         | Meaning                                                                                           |
| ---------------------------- | ------------ | ------------------------------------------------------------------------------------------------- |
| `malformed_transaction`      | decode       | Not canonical base64, over 1,232 bytes, bytes left over, a broken header or an index out of range |
| `unsupported_version`        | decode       | Not legacy or v0 (v1 transactions put the message first)                                          |
| `duplicate_account`          | decode       | An address appears twice                                                                          |
| `lookup_table_unavailable`   | decode       | The browser's loader can't supply a table the message names                                       |
| `lookup_index_out_of_range`  | decode       | An index past the end of a table                                                                  |
| `program_from_lookup_table`  | decode       | A program loaded from a table, which the runtime forbids                                          |
| `program_not_allowed`        | check        | A top-level instruction calls an unknown program                                                  |
| `instruction_not_allowed`    | check        | A known program, but an instruction this action may not carry                                     |
| `compute_budget_invalid`     | check        | Two limits or prices, a limit over 1,400,000, or a price without a limit                          |
| `unexpected_fee_payer`       | check        | The fee payer is neither the wallet nor a counterparty allowed to pay                             |
| `wallet_not_signer`          | check        | The wallet doesn't sign the transaction                                                           |
| `unexpected_signer`          | check        | A required signer the approval doesn't name                                                       |
| `signed_message_changed`     | signed       | The signed transaction's message differs from the checked one                                     |
| `signature_missing`          | signed       | The wallet's slot is still empty after signing                                                    |
| `unexpected_signature`       | signed       | Another slot changed during signing, or the wallet's slot was already filled when checked         |
| `signature_invalid`          | signed       | The wallet's slot doesn't hold the wallet's signature over the exact message                      |
| `transaction_not_checked`    | signed       | The object given was not one `checkTransaction` passed                                            |
| `simulation_failed`          | observe      | The simulation reported an error                                                                  |
| `simulation_unavailable`     | observe      | The RPC failed or answered badly                                                                  |
| `observation_incomplete`     | observe      | The observation leaves out the wallet or a writable account                                       |
| `lookup_table_mismatch`      | observe      | The RPC loaded other table addresses than the browser's loader                                    |
| `account_from_lookup_table`  | verify       | A send that uses a lookup table, or a swap that names one of the user's own accounts only in one  |
| `state_changed`              | observe      | Balances moved between the read and the simulation                                                |
| `fee_mismatch`               | observe      | The simulation charged another fee than the transaction implies                                   |
| `invalid_approval`           | verify       | The approval itself is malformed                                                                  |
| `wrong_recipient`            | verify       | The tokens go elsewhere than the contact or the contact's own token account                       |
| `wrong_token`                | verify       | Another token, or not the registry's decimals                                                     |
| `wrong_amount`               | verify       | Not exactly the approved amount                                                                   |
| `unexpected_movement`        | verify       | Something moves that the approval doesn't cover                                                   |
| `input_too_high`             | verify       | A swap takes more input than approved                                                             |
| `output_too_low`             | verify       | A swap returns less than the approved minimum                                                     |
| `fee_too_high`               | verify       | Fees (and tips) over the cap                                                                      |
| `deposit_too_high`           | verify       | An account deposit the user didn't hear, or a larger one                                          |
| `authority_changed`          | verify       | A new owner, delegate or close authority on something the user controls                           |
| `account_closed`             | verify       | One of the user's accounts closes (other than wrapped SOL in a swap)                              |
| `sol_reserve`                | verify       | Spending other than fees would leave under 0.005 SOL                                              |
| `invalid_request`            | send         | A malformed send request                                                                          |
| `recipient_is_sender`        | send, verify | The recipient is the wallet itself                                                                |
| `recipient_is_program`       | send, verify | The recipient is a program or a program's data                                                    |
| `recipient_is_token_account` | send, verify | The recipient is a token account, not a wallet                                                    |
| `recipient_not_wallet`       | send, verify | The recipient is another program's account, or off the Ed25519 curve                              |

## The allowlist

Each top-level instruction is recognized by its program, its discriminator, its exact data length wherever the layout is fixed, and its account count; anything else is refused. Checked 7 Dec 2026.

| Program                             | Instruction              | Shape                                                                                        | Send | Swap | Source                                                                                                                                                                                                                            |
| ----------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------- | ---- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compute Budget `ComputeBudget1111…` | SetComputeUnitLimit      | `02` + u32, no accounts                                                                      | yes  | yes  | Kit 8.6 `compute-budget-instruction`; Jupiter's RFQ checker allows only these two ([fill.rs](https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/order-engine-sdk/src/fill.rs))                                               |
| Compute Budget                      | SetComputeUnitPrice      | `03` + u64, no accounts                                                                      | yes  | yes  | as above; [compute units](https://developers.jup.ag/docs/swap/advanced/compute-units.md)                                                                                                                                          |
| System `1111…`                      | Transfer                 | u32 `2` + u64, 2 accounts                                                                    | yes  | yes  | `@solana-program/system` 0.16.0. In a swap: only from the wallet into its own wrapped SOL account                                                                                                                                 |
| Token `Tokenkeg…`                   | TransferChecked          | `0c` + u64 + u8, 4 accounts                                                                  | yes  | no   | `@solana-program/token` 0.18.0                                                                                                                                                                                                    |
| Token-2022 `TokenzQd…`              | TransferChecked          | `0c` + u64 + u8, 4 accounts                                                                  | yes  | no   | same layout as Token                                                                                                                                                                                                              |
| Token                               | SyncNative               | `11`, the account (and optionally the Rent sysvar)                                           | no   | yes  | `@solana-program/token` 0.18.0; Metis routes wrap SOL at the top level                                                                                                                                                            |
| Token                               | CloseAccount             | `09`, 3 accounts                                                                             | no   | yes  | as above; unwrapping SOL at the end of a route                                                                                                                                                                                    |
| Associated Token `ATokenGP…`        | CreateIdempotent         | `01`, 6 accounts                                                                             | yes  | yes  | `@solana-program/token` 0.18.0; [fill.rs](https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/order-engine-sdk/src/fill.rs) requires data `[1]`                                                                               |
| Jupiter aggregator `JUP6LkbZ…`      | route_v2                 | `bb64facc31c4af14`, at least 10 accounts                                                     | no   | yes  | Jupiter's IDL stored on chain (account `C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa`), seen in mainnet `/order` transactions                                                                                                     |
| Jupiter aggregator                  | shared_accounts_route_v2 | `d19853937cfed8e9`, at least 12 accounts                                                     | no   | yes  | as above                                                                                                                                                                                                                          |
| Jupiter order engine `61DFfeTK…`    | fill                     | `a860b7a35c0a28a0` + 3 × u64 + 5-byte trailer, 11 or 12 accounts, integrator fee 0, exact-in | no   | yes  | [order engine IDL](https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/idls/order_engine.json) and source; trailer from [RFQ quoting](https://developers.jup.ag/docs/swap/routing/rfq/v1/quoting.md) ("Non-standard payload") |

Refused by name, with tests built from the official clients: Token `Approve`, `ApproveChecked`, `SetAuthority`, `Revoke`, `Burn`, unchecked `Transfer`, `Batch`, `WithdrawExcessLamports`; Associated Token `Create` (not idempotent); System `Assign`, `AssignWithSeed`, `Allocate`, `AllocateWithSeed`, `CreateAccount`, `AdvanceNonceAccount` (so durable-nonce transactions, which could be held and landed later, are refused); every Token-2022 extension instruction; every BPF loader and Loader v4 instruction (unknown programs).

Left out of the swap allowlist until confirmed, so such orders are refused: System transfers to anyone but the wallet's own wrapped SOL account: Jito and Nozomi tips (the Jupiter client never asks for one), and transfers to Jupiter's gas sponsor (its gasless docs say the sponsor's cost is recovered by a higher swap fee and describe no transfer from the user; a transfer to it was once seen at the end of gasless transactions, but none is documented, so such orders are refused); Jupiter's v1 `route` and `shared_accounts_route` (their fixed arguments follow the variable-length route plan); Jupiter's exact-out, token-ledger and attestation routes (`/order` is exact-in, the ledger routes need `set_token_ledger`, the attestation routes are undocumented); every other aggregator instruction (`claim`, `close_token`, `create_token_account` and so on); Token-2022 `SyncNative`, `CloseAccount` and `TransferChecked` (an order carries them only with a `receiver` or referral fees, which VoxSol never sets); the programs the Dflow and OKX routers call (Jupiter's docs name none, so the Jupiter client should exclude those routers); Lighthouse assertions and the Ondo flash-fill programs.

## Signers

A send has the wallet as fee payer and sole signer. A swap may add only Jupiter's gas sponsor, `gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB`, which pays a gasless order's fee and may pay a new account's rent (compiled in as `JUPITER_GAS_SPONSOR` in `src/programs.ts`; the Jupiter client keeps the same address in `src/jupiter/order-signers.ts`), and the market maker a JupiterZ fill names in its own accounts, which pays a fill's fee. Anyone else signing or paying is refused.

A signed transaction held by whoever else signs it, or by anyone who intercepts it, can land at any time before its blockhash expires (about a minute). That holds for a fill too: durable nonces are refused, so a fill can't land after its blockhash expires, even when its `expire_at` is later. That is why the route's on-chain floor matters: it is the only thing that protects the user at that later moment.

## Jupiter's on-chain floor and fee

A simulation shows one possible outcome. What protects the user at landing is the minimum Jupiter's program itself enforces, so a swap's route instruction is read and bound to the approval before simulating (`src/swap/`).

**What a v2 route says.** From Jupiter's IDL stored on chain (account `C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa`), `route_v2` takes `in_amount` (u64), `quoted_out_amount` (u64), `slippage_bps`, `platform_fee_bps` and `positive_slippage_bps` (u16 each), then `route_plan` (a `Vec<RoutePlanStepV2>`); `shared_accounts_route_v2` has an `id` (u8) first. The fixed fields are read from the front; the route plan must have at least one step and room for as many as it claims. Its steps are not decoded. They name the exchanges the route passes through, Jupiter adds exchanges most weeks, and the generated table that used to read them refused every route through a new one. Nothing that protects the user is in them. The v1 `route` and `shared_accounts_route` put their fixed fields after the route plan and are refused.

**What landed transactions show.** On 7 Dec 2026 I read 70 recent Jupiter transactions from the public mainnet RPC (`getTransaction`, keyless). All 31 v2 routes among them parse with the generated table and end exactly at the end of their data. Three carry a platform fee:

- `5RRZmRxsGNxPSLuBEXLAfUUYrSZg7xJb8mimMyJXWJ2LEo5HM4hBttG5EdaJ7rvLXKu1ApjMMfEKprYk2NDTX59W` (v0, `route_v2`, SOL in, 50 bps): `in_amount` 30,000,000 lamports left the user; 150,000 of them (exactly 50 bps) went from the user's wrapped SOL account to a fee account, the first account after the ten named ones; 29,850,000 were swapped; the user received 813,151,504,949 base units against a `quoted_out_amount` of 813,148,003,894. The fee came off the input, and `in_amount` includes it.
- `CSGTyCY5MhW7TBQRxBeLqcD2RV6woePbhLouB4UTLVp3mpFijyMmmK2EYfpum8keqvtwtJLfJzE8QaHUDKfDLZV` (v0, `shared_accounts_route_v2`, USDT in, 10 bps): 101,473 base units of the 101,473,736 `in_amount` (10 bps, rounded down) stayed in a token account owned by the route's program authority; the user received 91,299,576,910,971 base units against a quote of 91,343,012,967,742 with 205 bps of slippage allowed.
- `3G3NvqVbixxQVVfYEJsPcxxyTSB3n5YxhW5C6Rbvq9Cuq7fLyhdMM1guEyZ7egQL1iqkLrrHnno9E7uAp1tL6XeL` (v1, `shared_accounts_route_v2`, SOL out, 85 bps): the route produced 1,585,705,264 lamports; 13,478,494 (85 bps, rounded down) went to a fee account; the user received 1,572,226,770 against a quote of 1,572,246,783. The fee came off the output, and the quote is net of it.

**What this establishes, and what it doesn't.** `in_amount` is exactly what leaves the user's source account, fee included when the fee is charged on the input; the checker requires it to be at most the approved input. `quoted_out_amount` is the quote net of the platform fee. Successful transactions can't show whether the slippage check is applied before or after the fee is taken from the output, and Jupiter's docs don't say. So the checker assumes the worse, and the server promises the user no more than it (`src/jupiter/order-minimum.ts`): the program guarantees only floor(floor(`quoted_out_amount` × (10,000 − `slippage_bps`) / 10,000) × (10,000 − `platform_fee_bps`) / 10,000), and that must be at least the approved minimum, or the swap is `output_too_low`. A JupiterZ fill is simpler: the order engine moves exactly `input_amount` from the taker and exactly `output_amount` to the taker, or fails, so `output_amount` must be at least the minimum.

**The fee.** The approval carries `maxRoutingFeeBps`, the highest routing fee rate the user was shown (the order's total `feeBps`, Jupiter's fee plus any gasless recoup). A route with a higher `platform_fee_bps` is `fee_too_high`, and so is any `positive_slippage_bps` above 0 (all 31 samples had 0). I could not establish which fee account is Jupiter's: the three fees above went to accounts owned by three different addresses (`6Gfahmxqn1VfJE1rZ3JsDZdztUKMc4F8bjR9pfu1XhWZ`, the program authority `HU23r7UoZbqTUuh3vA7emAGztFtqwTeVips789vqxxBw`, `9yj3zvLS3fDMqi1F8zhkaWfq8TZpZWHe6cz1Sgt7djXf`), none named in Jupiter's docs, and v2 routes pass it among the route's remaining accounts. So the checker bounds the fee's rate and the floor, not its destination.

**The accounts.** The route's transfer authority must be the wallet, its source the wallet's derived token account for the input, and its destination the wallet's derived account for the output (wrapped SOL for SOL); `route_v2`'s optional destination must be empty (the program's own address) or that same account; the mints must be the approved ones under the classic Token program. The event authority is held to nothing: it signs only Jupiter's own event log, and since 10 Dec 2026 shared routes name their program authority there. A fill's taker must be the wallet, and each side the wallet's own account, or none when native SOL moves.

## Jupiter's programs can change

Jupiter's aggregator and its order engine are upgradeable programs. The layouts this package reads (route arguments, the fill's arguments and trailer, every account position) are those of the IDLs as read on 7 Dec 2026, and real orders passed the whole check on 11 Dec 2026 against the programs below. Both are owned by the upgradeable BPF loader, with the same upgrade authority, `CvQZZ23qYDWF2RUpxYJ8y9K4skmuvYEEjH7fK58jtipQ`:

| Program                                                     | Program data account                           | Last deployed at slot |
| ----------------------------------------------------------- | ---------------------------------------------- | --------------------- |
| Aggregator `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`    | `4Ec7ZxZS6Sbdg5UGSLHbAnM7GQHp2eFd4KYWRexAipQT` | 479,821,452           |
| Order engine `61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH` | `7rY1cT6RoBRmFqpMotMjVsQERnrLcYmdZyWS31g39tK1` | 357,745,298           |

The slot is the first 8 bytes after the 4-byte tag of the program data account (`getAccountInfo` with `dataSlice` `{ offset: 0, length: 45 }`). Reading the slot is not enough: what broke swaps was mostly Jupiter's API and its choice of routes, which no program upgrade shows. The job that matters asks Jupiter for real orders and runs this check on them (the mainnet canary). Sends don't depend on Jupiter and can carry on.

## Signed messages

PLAN.md section 2, "Contacts are signed by you": every change to the address book, and the user's first-use statement, carry the wallet's signature, so VoxSol's server can't slip an address into an address book, bring back a removed contact or invent an acceptance. `@voxsol/solana/message` builds the exact bytes the wallet signs, reads them back, and verifies a signature. The browser and the server use the same code, and the same fields always give the same bytes, so the server stores the fields and the signature and rebuilds the bytes to check them.

**The envelope.** Signing raw text is dangerous: bytes a user signs could also be a valid transaction message. Every message is wrapped in Solana's off-chain message format, version 1 ([sRFC 3](https://github.com/solana-foundation/SRFCs/discussions/3), checked 7 Dec 2026), through Kit 8.6's own codec (`getOffchainMessageV1Encoder`): `0xff`, `solana offchain`, the version `0x01`, the signer count `0x01`, the wallet's 32-byte public key, then the text in UTF-8 to the end. No transaction message can start with `0xff` (a legacy message starts with its signer count, v0 with `0x80`), so these bytes can never authorize a transaction. Version 1 is the one the Wallet Standard's `solana:signOffchainMessage` produces and Kit's verifier helpers take; it has no application domain, so the text's first line names its purpose.

**The text.** Fixed lines in English, joined by a line feed, with no line feed at the end. Values fill the rest of their line and none may break it. A name in a change follows the book format's own rule, `isBookName`: 1 to 128 UTF-16 code units of well-formed text (no lone surrogate, no U+FFFD), no C0 or C1 control (so no tab or line break), no U+2028 or U+2029, no space at either end. That rule is frozen, written as explicit code points rather than Unicode properties, and borrows nothing from `@voxsol/intents`: it must never be tightened without a new message version, or signed books would stop hashing and their contacts couldn't be removed. Adding a name also needs today's evolving rule, `contactNameProblem` from `@voxsol/intents`, which `bookAfterChange` applies and which must stay inside the frozen one. The change number is 1 or more in decimal; the hash is 64 lowercase hex digits; times are `Date.prototype.toISOString` output in UTC; user IDs are Privy DIDs; versions are letters, digits, dots and dashes.

```text
VoxSol address book change
I make this change to my VoxSol address book.
Action: <add or remove>
Name: <name>
Address: <the contact's address>
Change number: <1, then the previous change's number plus 1>
Address book after this change: <addressBookHash of the whole book after it>
Wallet: <the signing wallet>
Signed at: <ISO time>
```

```text
VoxSol first-use statement
I confirm that I am 18 years of age or older.
I accept the VoxSol Terms of Service and Privacy Notice in the versions below.
Terms of Service version: <version>
Privacy Notice version: <version>
VoxSol user ID: <did:privy:...>
Wallet: <the signing wallet>
Signed at: <ISO time>
```

**The book.** Each change signs the state of the whole book after it. `addressBookText` is the canonical form: one line per contact, the name, a tab and the address, sorted by the UTF-8 bytes of each line compared as unsigned numbers (not UTF-16 code units, which put an emoji before U+E000 to U+FFFF), joined with line feeds, no line feed at the end, the empty string for an empty book. The sort is on bytes, not on a name key, so it never changes when the look-alike table does. `addressBookHash` is SHA-256 of that form as lowercase hex (`EMPTY_ADDRESS_BOOK_HASH` for none). `bookAfterChange` applies one change: adding refuses a name that fails today's rule or is already in use (`contactNameKey`); removing needs exactly that name and address. The browser verifies the latest change's signature against the session's wallet, recomputes the hash from the contacts the server sends and requires it to match, and remembers per wallet, in local storage, the highest change number it has seen, refusing any older book (or another book under the same number). A book that fails any of these is unusable as a whole.

**Reading and verifying.** `parseSignedMessage` takes a version 1 envelope with exactly one signer, who must be the message's own wallet, and exactly the lines of one kind: nothing before, between or after, no other label, no carriage return. The decoded message must encode back to the same bytes, so a second spelling (invalid UTF-8 the decoder repairs, a NUL it drops) is refused. `verifySignedMessage` then requires the expected kind (a book change never verifies as a first-use statement, nor the reverse) and the expected wallet, which must come from the signed-in session, and checks the Ed25519 signature over the exact bytes with WebCrypto. Every answer is `{ ok: true, value }` or `{ ok: false, problem }` with a problem from `MESSAGE_PROBLEMS`: `invalid_field`, `malformed`, `wrong_kind`, `wrong_wallet`, `signature_invalid`.

**What it does not do.** A signature says the wallet signed these words at some time; it is not a fresh approval. The memory of the newest change lives on one device: a new device, a cleared browser or a private window has none and trusts the highest number the server shows it, so a server could show such a device an older book the user signed. Nor can it make the server keep a change: a server can refuse or drop the newest one, and a device that never saw it can't tell. Two devices changing the book at once get `change_conflict` from the server for the second, which reloads and tries again.

## What the check does not protect against

- **A hacked front end.** The check runs in the app's own code. A hacked app can skip it (PLAN.md section 5, the residual risk).
- **The browser's RPC.** It trusts the simulation from the browser's own provider. A lying provider could fake the post-state; the cross-checks only catch extras that disagree. It could not, even working with whoever built the transaction, pass a stranger's account off as the user's or the contact's: those must be named in the bytes the wallet signs, never by a lookup table (`account_from_lookup_table`). Keep that provider separate from anything VoxSol's server controls. Some providers (Helius's published spec among them) omit `preBalances`, `preTokenBalances` and `loadedAddresses`. On those, the check cannot detect balances moving between its own read and the simulation, or a lookup table the RPC resolved differently from the browser's loader: it still simulates no earlier than its read (`minContextSlot`), compares against its own reads, and the decoded instructions it binds come from its own loader.
- **Cross-program calls.** It checks top-level instructions and what happens to the accounts it observes. Every program the transaction calls, and every program those call, runs with the user's signing authority; the check trusts the allowlisted Jupiter programs to invoke only what they should and does not inspect their calls. It observes the wallet and the wallet's token accounts, nothing else the wallet controls: stake accounts, a Swig wallet whose root is the user's wallet, a nonce account the wallet authorizes, another program's account naming the wallet as authority. PLAN.md section 2's rule that a Swig authority being added must be this device's own key is not enforced here: Swig instructions are refused outright today.
- **An aggregator route at landing.** A route can behave differently at landing than in the simulation: a pool moves, or someone trades ahead of the user. Once the route is bound, only Jupiter's on-chain floor protects the user, and anything above the approved minimum stays extractable by whoever moves the price first. A signed transaction can also be held and landed any time before its blockhash expires (see "Signers").
- **Signatures it can't see.** A market maker's signature is added during `/execute`. A signature can't change what a message does, so the check is still sound; the simulation runs with `sigVerify: false`.
- **What Privy returns.** Privy's embedded wallet signs through Privy's API, which returns the whole transaction. Call `confirmSignedTransaction` on what comes back; it verifies the wallet's signature and that nothing else changed.
- **Small drains inside the caps.** A swap's fee-and-tip cap can't tell a tip from any other SOL leaving, so it bounds both.
- **Prices.** Values in the preview come from the caller's `valueOf`; the check never reads a price.
- **The address book.** A send binds the recipient the approval names. That the contact is the right person is the signed address book's job.
- **Mints outside the registry.** Only registry tokens (classic Token program) can be approved. Token-2022 mint extensions (transfer fees, hooks, permanent delegates) are not modelled.
- **Lookup tables.** The loader reads each table itself and requires the address lookup table program as its owner; Kit's `fetchAddressesForLookupTables` does not check the owner, so it is not used. A table a newer RPC resolves differently is caught only where the RPC returns `loadedAddresses` (above).
- **What the server quoted.** The approved minimum and `maxRoutingFeeBps` come from the server's quote, which the user hears and approves. The check binds the transaction to them, but cannot tell whether they were fair: a hostile server can quote a lower minimum or a higher fee rate than the market would give, and only an independent price would show it. The fee's destination is not bound either (see "Jupiter's on-chain floor and fee"), so a hostile server can keep up to the fee rate.
- **Old browsers.** Verifying the wallet's signature after signing needs Ed25519 in WebCrypto: Chrome and Edge 137 and later, Firefox 129 and later, Safari 17 and later (and Node 22). Without it `confirmSignedTransaction` refuses every transaction. The app should call `canVerifySignatures()` (from `@voxsol/solana/verify`) at start-up and tell the user before they try.
- **Which wallet.** Everything is checked relative to `approval.wallet`. It must come from the signed-in session (the user's own Privy wallet), never from the server, or the check would protect the wrong account.
- **Fee rules changing.** The base fee is 5,000 lamports per signature. If that changes, checks fail with `fee_mismatch` until this code is updated.

## Tests

`pnpm --filter @voxsol/solana test`. `pnpm --filter @voxsol/solana test`. The send builders, the observer and the end-to-end send checks run on [LiteSVM](https://www.npmjs.com/package/litesvm) 1.6.3 (tests only), which executes the real System, Token and Associated Token programs, so post-states are real. Jupiter's programs are not in LiteSVM, so swap outcomes come from scripted simulations, and route arguments from real mainnet instructions. The tests include every hostile case from the brief. An outside review removed checks one at a time and found some that no test noticed; each now has a test that fails without it, and every one was confirmed by removing the check again.
