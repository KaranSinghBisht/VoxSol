# @voxsol/solana

VoxSol's Solana code on `@solana/kit` 8.6: the check the browser runs before every signature, and the builders for simple sends. Later it will also hold the Jupiter client (`./jupiter`, server only) and the Swig adapter.

PLAN.md section 2, "The browser checks before it signs": before any signature, the app decodes the transaction and checks it on its own, so a hacked or wrong server cannot get a signature on something the user did not approve. The same code runs on the server, which builds the transaction and the first preview.

Everything here is plain TypeScript that runs in the browser and in Node 22, with no Node-only API. All RPC access goes through small interfaces the caller injects, so tests need no network. Amounts are `bigint` base units end to end. Token mints, symbols and decimals come only from `TOKENS` in `@voxsol/intents`.

## Entry points

Import a subpath, so the browser bundle holds only what it uses.

| Import                   | What it gives you                                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@voxsol/solana/verify`  | `checkTransaction(wire, approval, { loadLookupTables, rpc })`: the whole check in one call. `validateApproval`, `verifySendOutcome`, `verifySwapOutcome`, and `toBalanceDiff`, which turns a passed check into the `@voxsol/spoken-preview` input |
| `@voxsol/solana/decode`  | `decodeTransaction(wire, loadLookupTables)`: a base64 legacy or v0 transaction as its fee payer, signers (and which have signed), accounts and instructions. `createLookupTableLoader(rpc)`                                                       |
| `@voxsol/solana/check`   | `checkInstructions(decoded, 'send' \| 'swap')` (the allowlist and the compute budget), `checkSigners(decoded, { wallet, counterparties })`, `confirmSignedTransaction(checked, signed, wallet)`, the program addresses                            |
| `@voxsol/solana/observe` | `observeTransaction(request, rpc)` and its pure core `observeChange`: what a simulation says changes for the user. `createObservationRpc(rpc)`, `userTokenAccountsOf(wallet)`, `associatedTokenAddress(owner, mint)`                              |
| `@voxsol/solana/send`    | `buildSolTransfer(request)` and `buildTokenTransfer({ ...request, token })`: unsigned sends from the wallet. `checkRecipient`                                                                                                                     |
| `@voxsol/solana`         | All of the above, for the server                                                                                                                                                                                                                  |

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
4. **After signing, before sending**, `confirmSignedTransaction(wire, signedWire, wallet)` confirms the signer returned the same message with only the wallet's signature slot filled in.

The approval says what the user heard. A send: `{ kind: 'send', wallet, token, amount, recipient, maxNetworkFee, accountDeposit }`, where `recipient` comes from the signed address book and `accountDeposit` is 0 unless the recipient has no account for the token yet. A swap: `{ kind: 'swap', wallet, input: { token, maxAmount }, output: { token, minAmount }, maxFeesAndTips, maxAccountDeposit, counterparties }`, where `counterparties` names the market maker or gasless sponsor from the order response (`{ address, mayPayFee }`, at most two).

## The RPC calls a caller makes

All at `confirmed`, on the browser's own connection:

| When                                | Call                                                                                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A v0 transaction with lookup tables | `getMultipleAccounts(tables, { encoding: 'jsonParsed' })`, through Kit's `fetchAddressesForLookupTables`                                                                                                         |
| Before simulating                   | `getMultipleAccounts([wallet, ...every writable account], { encoding: 'base64' })`                                                                                                                               |
| The simulation                      | `simulateTransaction(wire, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, minContextSlot: <the slot of the read above>, accounts: { addresses: <the same list>, encoding: 'base64' } })` |
| Building a send (server)            | `getLatestBlockhash()`, and `getAccountInfo(recipient, { encoding: 'base64' })` so the builder knows what the recipient is                                                                                       |

Why these options: `sigVerify: false` because the user hasn't signed yet; `replaceRecentBlockhash: false` so the simulation runs the exact bytes that will be signed (an expired blockhash fails the check, which is right); `minContextSlot` so the simulation never runs on state older than the read; `accounts` returns the post-state of the requested addresses, and an RPC node accepts at most as many addresses as the transaction has accounts. Checked on 7 Dec 2026 against Agave's `RpcSimulateTransactionConfig` and `RpcSimulateTransactionResult` (`rpc-client-types`) and its `simulate_transaction` handler (`rpc/src/rpc.rs`), and against Kit 8.6's `SimulateTransactionApi` types.

Newer nodes also return `fee`, `preBalances`, `preTokenBalances` and `loadedAddresses`. When present, the check compares them with its own reads: other lookup-table addresses are `lookup_table_mismatch`, other starting balances `state_changed` (something moved between the read and the simulation; try again), another fee `fee_mismatch`. Helius's published spec doesn't list these fields, so the check works without them.

## What "changes for the user" means

`observeChange` reads the wallet and every account the transaction can write, before and after:

- **The user's accounts** are the wallet, the associated token accounts derived for every registry token, and any token account the wallet owns before or after. None come from a server.
- **Movements** are per mint: what leaves and what arrives, in base units, netted. Native SOL and wrapped SOL are one movement under the wrapped SOL mint, as `@voxsol/spoken-preview` expects, so wrapped SOL can't hide a SOL outflow.
- **The fee** is apart: 5,000 lamports per signature and the priority fee (price times limit, rounded up). The SOL movement excludes it.
- **Deposits** are apart: lamports moving into the user's own new token accounts, lamports refunded from closed ones, and token accounts opened for others (a recipient's).
- **Authority changes**: the wallet assigned to another program or given data; a token account given a new owner, a new or larger delegate, a close authority, moved to another program, or given different Token-2022 extensions.
- **Closed accounts**: the user's accounts that existed before and are gone after.

## What is checked against the approval

**Send.** Exactly one transfer, of the approved token: a System transfer for SOL, or a `TransferChecked` with the registry's mint and decimals from the wallet's associated token account. It goes to the contact or to the contact's associated token account, which the check derives, for exactly the approved amount. At most one account creation, for that recipient, paid by the wallet. After simulating: exactly that amount leaves and arrives there; the only other SOL that leaves is the deposit for the recipient's new account, no more than the user heard; the wallet pays the fee, under the cap.

**Swap.** At most the approved input leaves. At least the approved minimum arrives. The fee plus any tips stay under one cap: when the input is SOL, tips can't be told apart from input, so input plus what is left of the cap is the limit. Deposits into the user's own new accounts stay under another cap. A gasless sponsor may send SOL only to pay for the user's new accounts. No other token moves, and only wrapped SOL accounts may close (that is how a route unwraps SOL).

**Both.** Nothing the user controls gets a new owner, delegate or close authority. The SOL reserve: SOL the user spends other than the network fee and priority fee (transfers, wraps, account deposits) must leave at least 0.005 SOL in the wallet; the fee itself may come out of the reserve, up to the fee cap, so a wallet under the reserve can still move its tokens out.

## Refusal reasons

| Reason                       | Step    | Meaning                                                                                           |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| `malformed_transaction`      | decode  | Not canonical base64, over 1,232 bytes, bytes left over, a broken header or an index out of range |
| `unsupported_version`        | decode  | Not legacy or v0 (v1 transactions put the message first)                                          |
| `duplicate_account`          | decode  | An address appears twice                                                                          |
| `lookup_table_unavailable`   | decode  | The browser's loader can't supply a table the message names                                       |
| `lookup_index_out_of_range`  | decode  | An index past the end of a table                                                                  |
| `program_from_lookup_table`  | decode  | A program loaded from a table, which the runtime forbids                                          |
| `program_not_allowed`        | check   | A top-level instruction calls an unknown program                                                  |
| `instruction_not_allowed`    | check   | A known program, but an instruction this action may not carry                                     |
| `compute_budget_invalid`     | check   | Two limits or prices, a limit over 1,400,000, or a price without a limit                          |
| `unexpected_fee_payer`       | check   | The fee payer is neither the wallet nor a counterparty allowed to pay                             |
| `wallet_not_signer`          | check   | The wallet doesn't sign the transaction                                                           |
| `unexpected_signer`          | check   | A required signer the approval doesn't name                                                       |
| `signed_message_changed`     | signed  | The signed transaction's message differs from the checked one                                     |
| `signature_missing`          | signed  | The wallet's slot is still empty after signing                                                    |
| `unexpected_signature`       | signed  | Another slot changed during signing                                                               |
| `simulation_failed`          | observe | The simulation reported an error                                                                  |
| `simulation_unavailable`     | observe | The RPC failed or answered badly                                                                  |
| `observation_incomplete`     | observe | The observation leaves out the wallet or a writable account                                       |
| `lookup_table_mismatch`      | observe | The RPC loaded other table addresses than the browser's loader                                    |
| `state_changed`              | observe | Balances moved between the read and the simulation                                                |
| `fee_mismatch`               | observe | The simulation charged another fee than the transaction implies                                   |
| `invalid_approval`           | verify  | The approval itself is malformed                                                                  |
| `wrong_recipient`            | verify  | The tokens go elsewhere than the contact or the contact's own token account                       |
| `wrong_token`                | verify  | Another token, or not the registry's decimals                                                     |
| `wrong_amount`               | verify  | Not exactly the approved amount                                                                   |
| `unexpected_movement`        | verify  | Something moves that the approval doesn't cover                                                   |
| `input_too_high`             | verify  | A swap takes more input than approved                                                             |
| `output_too_low`             | verify  | A swap returns less than the approved minimum                                                     |
| `fee_too_high`               | verify  | Fees (and tips) over the cap                                                                      |
| `deposit_too_high`           | verify  | An account deposit the user didn't hear, or a larger one                                          |
| `authority_changed`          | verify  | A new owner, delegate or close authority on something the user controls                           |
| `account_closed`             | verify  | One of the user's accounts closes (other than wrapped SOL in a swap)                              |
| `sol_reserve`                | verify  | Spending other than fees would leave under 0.005 SOL                                              |
| `invalid_request`            | send    | A malformed send request                                                                          |
| `recipient_is_sender`        | send    | The recipient is the wallet itself                                                                |
| `recipient_is_program`       | send    | The recipient is a program or a program's data                                                    |
| `recipient_is_token_account` | send    | The recipient is a token account, not a wallet                                                    |
| `recipient_not_wallet`       | send    | The recipient is another program's account                                                        |

## The allowlist

Each top-level instruction is recognized by its program, its discriminator, its exact data length wherever the layout is fixed, and its account count; anything else is refused. Checked 7 Dec 2026.

| Program                             | Instruction              | Shape                                                                                        | Send | Swap | Source                                                                                                                                                                                                                                      |
| ----------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------- | ---- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compute Budget `ComputeBudget1111…` | SetComputeUnitLimit      | `02` + u32, no accounts                                                                      | yes  | yes  | Kit 8.6 `compute-budget-instruction`; Jupiter's RFQ checker allows only these two ([fill.rs](https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/order-engine-sdk/src/fill.rs))                                                         |
| Compute Budget                      | SetComputeUnitPrice      | `03` + u64, no accounts                                                                      | yes  | yes  | as above; [compute units](https://developers.jup.ag/docs/swap/advanced/compute-units.md)                                                                                                                                                    |
| System `1111…`                      | Transfer                 | u32 `2` + u64, 2 accounts                                                                    | yes  | yes  | `@solana-program/system` 0.16.0. In a swap: wrapping SOL, a gasless order's rent repayment, a tip ([gasless](https://developers.jup.ag/docs/swap/advanced/gasless.md), [order](https://developers.jup.ag/docs/api-reference/swap/order.md)) |
| Token `Tokenkeg…`                   | TransferChecked          | `0c` + u64 + u8, 4 accounts                                                                  | yes  | no   | `@solana-program/token` 0.18.0                                                                                                                                                                                                              |
| Token-2022 `TokenzQd…`              | TransferChecked          | `0c` + u64 + u8, 4 accounts                                                                  | yes  | no   | same layout as Token                                                                                                                                                                                                                        |
| Token                               | SyncNative               | `11`, the account (and optionally the Rent sysvar)                                           | no   | yes  | `@solana-program/token` 0.18.0; Metis routes wrap SOL at the top level                                                                                                                                                                      |
| Token                               | CloseAccount             | `09`, 3 accounts                                                                             | no   | yes  | as above; unwrapping SOL at the end of a route                                                                                                                                                                                              |
| Associated Token `ATokenGP…`        | CreateIdempotent         | `01`, 6 accounts                                                                             | yes  | yes  | `@solana-program/token` 0.18.0; [fill.rs](https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/order-engine-sdk/src/fill.rs) requires data `[1]`                                                                                         |
| Jupiter aggregator `JUP6LkbZ…`      | route_v2                 | `bb64facc31c4af14`, at least 10 accounts                                                     | no   | yes  | Jupiter's IDL stored on chain (account `C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa`), seen in mainnet `/order` transactions                                                                                                               |
| Jupiter aggregator                  | shared_accounts_route_v2 | `d19853937cfed8e9`, at least 12 accounts                                                     | no   | yes  | as above                                                                                                                                                                                                                                    |
| Jupiter aggregator                  | route                    | `e517cb977ae3ad2a`, at least 9 accounts                                                      | no   | yes  | on-chain IDL (not seen in recent transactions)                                                                                                                                                                                              |
| Jupiter aggregator                  | shared_accounts_route    | `c1209b3341d69c81`, at least 13 accounts                                                     | no   | yes  | on-chain IDL (not seen in recent transactions)                                                                                                                                                                                              |
| Jupiter order engine `61DFfeTK…`    | fill                     | `a860b7a35c0a28a0` + 3 × u64 + 5-byte trailer, 11 or 12 accounts, integrator fee 0, exact-in | no   | yes  | [order engine IDL](https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/idls/order_engine.json) and source; trailer from [RFQ quoting](https://developers.jup.ag/docs/swap/routing/rfq/v1/quoting.md) ("Non-standard payload")           |

Refused by name, with tests built from the official clients: Token `Approve`, `ApproveChecked`, `SetAuthority`, `Revoke`, `Burn`, unchecked `Transfer`, `Batch`, `WithdrawExcessLamports`; Associated Token `Create` (not idempotent); System `Assign`, `AssignWithSeed`, `Allocate`, `AllocateWithSeed`, `CreateAccount`, `AdvanceNonceAccount` (so durable-nonce transactions, which could be held and landed later, are refused); every Token-2022 extension instruction; every BPF loader and Loader v4 instruction (unknown programs).

Left out of the swap allowlist until confirmed, so such orders are refused: Jupiter's exact-out, token-ledger and attestation routes (`/order` is exact-in, the ledger routes need `set_token_ledger`, the attestation routes are undocumented); every other aggregator instruction (`claim`, `close_token`, `create_token_account` and so on); Token-2022 `SyncNative`, `CloseAccount` and `TransferChecked` (an order carries them only with a `receiver` or referral fees, which VoxSol never sets); the programs the Dflow and OKX routers call (Jupiter's docs name none, so the Jupiter client should exclude those routers); Lighthouse assertions and the Ondo flash-fill programs.

## What the check does not protect against

- **A hacked front end.** The check runs in the app's own code. A hacked app can skip it (PLAN.md section 5, the residual risk).
- **The browser's RPC.** It trusts the simulation from the browser's own provider. A lying provider could fake the post-state; the cross-checks only catch extras that disagree. Keep that provider separate from anything VoxSol's server controls.
- **Inner instructions.** It checks top-level instructions and what happens to the accounts it observes. It trusts the allowlisted Jupiter programs to invoke only what they should, and doesn't inspect their CPIs. Accounts the user controls through something other than token ownership are not observed: a Swig wallet whose root is the user's wallet, a stake account, another program's account naming the wallet as authority. PLAN.md section 2's rule that a Swig authority being added must be this device's own key is not enforced here: Swig instructions are refused outright today.
- **Races.** State can change between the simulation and the landing. A swap's minimum is enforced on chain by Jupiter's slippage threshold, which this check doesn't decode; it checks the simulated output against the approved minimum.
- **Signatures it can't see.** A market maker's signature is added during `/execute`. A signature can't change what a message does, so the check is still sound; the simulation runs with `sigVerify: false`.
- **What Privy returns.** Privy's embedded wallet signs through Privy's API, which returns the whole transaction. Call `confirmSignedTransaction` on what comes back; it does not verify the signature itself (the network does).
- **Small drains inside the caps.** A swap's fee-and-tip cap can't tell a tip from any other SOL leaving, so it bounds both.
- **Prices.** Values in the preview come from the caller's `valueOf`; the check never reads a price.
- **The address book.** A send binds the recipient the approval names. That the contact is the right person is the signed address book's job.
- **Mints outside the registry.** Only registry tokens (classic Token program) can be approved. Token-2022 mint extensions (transfer fees, hooks, permanent delegates) are not modelled.
- **Fee rules changing.** The base fee is 5,000 lamports per signature. If that changes, checks fail with `fee_mismatch` until this code is updated.

## Tests

`pnpm --filter @voxsol/solana test`. The send builders, the observer and the end-to-end send checks run on [LiteSVM](https://www.npmjs.com/package/litesvm) 1.6.3 (tests only), which executes the real System, Token and Associated Token programs, so post-states are real. Jupiter's programs are not in LiteSVM, so swap outcomes come from scripted simulations. Every hostile case from the brief has a test that names its refusal.
