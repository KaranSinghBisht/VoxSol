# @voxsol/allowance

The AI allowance on Swig, built by hand on `@solana/kit` 8.6.0. It started as a spike (7 Dec 2026: can Swig enforce what `PLAN.md` section 3 promises?) and is now the library the app calls: a **plan** for every allowance transaction, a **reader** for the Swig account, the **clock** for "₹500 left until about 3:40 pm tomorrow", and the **check** the browser runs before the device key signs. Pure functions: no network, no clock, no keys; they take public keys and return unsigned Kit messages. 185 Vitest tests run a real copy of the Swig program in LiteSVM.

This README is still the findings document. The spike's findings stand where the tests still show them; two are corrected below (the race-free refill, and how setup is sized), and the program won both times. An independent review re-ran the spike's suite against its own dump of the live program and confirmed its findings; a security review of the library (7 Dec) approved it after the fixes now in it: contacts derived, Jupiter pinned, one route parser, the outcome check, and the rest below.

## Recommendation

**Build the allowance on Swig, with changes.** Every limit the plan needs is enforced by the program (the monthly cap in a changed form, item 2), and everything the device key, or a hostile program the trade role allows, tried outside its caps was refused, on both the published release and the program live on mainnet today. What changes in the plan:

1. **Pin and watch the binary.** The live program matches no published source: Swig's latest release is still the head of its main branch, so the live build comes from an unpublished branch. It was upgraded on 16 Nov and 1 Dec after the last verified build, its capacity was extended on 7 Dec (02:21 UTC), and it was upgraded again about 14 hours later (7 Dec, 16:49:33 UTC), still with no release. The library's 168 tests at commit `398f4bd` passed against that build at 16:57 UTC. `pnpm --filter @voxsol/allowance test:live` and the daily `swig-live` workflow catch any change (below). Keep the ₹2,000 cap, and do not switch the AI back on after an upgrade until that check passes again.
2. **"Daily and monthly" becomes "daily, plus a total the passkey refills".** Swig holds one recurring limit per token per role and refuses a second. Use a daily recurring limit and a one-off total (`TokenLimit`). Once the trade role has spent, changing it means rewriting the whole role, which restarts the daily window. Refill by **parking** the role (built: `planRefillPark`, `planRefillRewrite`, below), not by removing it: removal deletes the counters, so what was left can no longer be read. MCP tightening becomes a server-side rule ("What this means for the plan").
3. **Replace the device with `ReplaceAuthorityV1`**, not remove-and-add: one root transaction that keeps the role ids and the spent counters (`planReplaceDevice`, 441 bytes with the new device's float). Remove-and-add gives new ids and refills every cap.
4. **Setup is three root transactions for the beta configuration** (a trade role for SOL, USDC and USDT; three contacts each paid in USDC and USDT, which is 6 contact entries; a pay total per token): the Swig with its rent claimer, token accounts and funding (939 bytes), the trade role (741), the pay role (1,101). `planSetup` packs roles into the transaction before them whenever they fit, so smaller configurations take two (3 tokens and 3 contacts in USDC only; 2 tokens and 2 contacts in both) or one (1 token, no contacts yet).
5. **Set the main wallet as rent claimer** in the first setup transaction (`planSetup` does). Without it, a device that removes its own roles keeps about 0.0059 SOL of rent the main wallet paid. With it, every removal must name the claimer (the plans do, from the reader), and it can never be changed.
6. **Size each token's total from prices**, for both roles, so that together they stay under ₹2,000 after a price rise (`sizeTotals`; `planSetup` takes prices and shares, never totals).

Do not adopt Swig's TypeScript SDK (below). The fallback (keep the allowance on a mainnet fork for the demo) is not needed on what was found; it stays the answer if Swig cannot say what is deployed.

## The library

```ts
// Plans: unsigned Kit messages (fee payer set, no lifetime), the signer, the size, typed effects.
planSetup(input: SetupInput): Promise<PlanResult<SetupPlan>>
planTrade(input: TradeInput): Promise<PlanResult<PlannedTransaction>>
planPay(input: PayInput): Promise<PlanResult<PlannedTransaction>>
planRefillPark(input: ParkInput): PlanResult<PlannedTransaction>
planRefillRewrite(input: RewriteInput): Promise<PlanResult<RefillPlan>>
planReplaceDevice(input: ReplaceDeviceInput): PlanResult<PlannedTransaction>
planTopUpFloat(input: TopUpInput): PlanResult<PlannedTransaction>
planStopAi(input: StopInput): PlanResult<PlannedTransaction>
planMoveHome(input: HomeInput): Promise<PlanResult<PlannedTransaction>>
planStopAndHome(input: StopAndHomeInput): Promise<PlanResult<PlannedTransaction[]>>

// Reading the Swig account.
readAllowance(data: Uint8Array, slot: bigint): AllowanceView   // throws on data that is not a Swig config account
matchesPreset(view: AllowanceView, preset: AllowancePreset): Promise<PresetMatch>
estimateSlotTime(input: SlotClockInput): SlotTime

// The check before the device key signs: the bytes, then the simulated outcome.
decodeSignV2(instruction: DecodedInstruction): AllowanceChecked<DecodedSignV2>
checkAllowanceTransaction(tx: DecodedTransaction, expected: ExpectedAllowanceTransaction): Promise<AllowanceChecked<CheckedAllowanceTransaction>>
checkAllowanceOutcome(observed: ObservedChange, expected: ExpectedAllowanceTransaction): Promise<AllowanceChecked<CheckedOutcome>>
```

- **Two addresses are never inputs.** The trade role's program is Jupiter's, fixed in the library (`JUPITER_PROGRAM_ADDRESS`); no input, preset or plan can name another, and `matchesPreset` refuses a trade role for any other program. The tests need no other: the swap stand-in is loaded at Jupiter's own address in LiteSVM, so there is no injection point at all, test-only or otherwise. A contact is a wallet; its token account for each token is its associated token account, derived in `planSetup`, the preset check, `planPay` and both checks, as `@voxsol/solana`'s ordinary sends do. An input naming a token account or a program is refused (`invalid_input`), not ignored. A contact needs an associated account for each token before the AI can pay it: the pay role may call only the token program, so it cannot open one; the screen opens it from the main wallet.
- **Plans** validate every input with zod and refuse with a fixed code (`PLAN_REFUSALS`: `invalid_input`, `too_large` with the size, `too_many_accounts`, ...) rather than throwing. Each `PlannedTransaction` carries `message` (Kit, signer metas as bare public keys), `signer` (`main` or `device`, and its address), `size` (the serialized size, signatures included; the tests assert it equals what was sent) and `effects` (a typed list a preview and a checker can read: `create_allowance`, `move_token`, `add_role`, `park_role`, `swap`, `pay`, `close_token_account`, `left_behind`, ...). The caller sets a blockhash, attaches its signer (`addSignersToTransactionMessage`) and signs. `planSetup` returns the `AllowancePreset` it set up; keep it for `matchesPreset`.
- **Move AI funds home** moves every listed token home, closes the allowance's token accounts once empty (`closeTokenAccounts: true`; their rent, about 0.002 SOL each, goes home; closing them ends trading until they are opened again), unwraps SOL, and sends the wallet address's SOL home. Its last effect, `left_behind`, lists what stays and why: the Swig account and its rent (kept so the AI can be turned back on; closing it is Swig's `CloseSwigV1`, not planned), the wallet address's rent-exempt minimum, any token account kept open, wrapped SOL not unwrapped, and any token account the caller did not list.
- **The reader** gives the root, the rent claimer, and per role its key, its programs, and per token and per contact: the cap, what has been spent, the window the counter sits in (fixed for trade caps, rolling for contacts), what is left at the slot given (the lower of the window and the total, refills included) and the slot at which that rises. Swig refills counters only when someone spends, so the chain's counters go stale; `src/windows.ts` (held to the program over a 60-step walk) supplies the refills.
- **`matchesPreset`** finds the roles by what they hold (an id is not proof: a role removed and added back gets a new one) and names the first difference: root key, key type or permissions, rent claimer, anything else in the account's tail (an authorization lock), a role VoxSol did not create (a trade role for a program other than Jupiter's among them), the device key, an extra permission or program, a token or contact added or missing (a contact limit naming any account but the contact's derived one), a window or cap changed (a 1-slot pay window among them), a counter above its cap, a recurring limit on the pay role, a total above the preset. Counters may differ and a total may be lower, never higher. The app refuses an allowance that does not match.
- **The clock** turns a reset slot into clock time from slot-duration samples and their read times, all passed in, and gives times only rounded to its own margin (`aroundMs` and `byMs`, both on a `stepMs` of 1, 5, 15, 30 or 60 minutes). The margin is half the samples' spread plus a drift allowance of 1% of the mean slot time, times the slots to go: a reset 400,000 slots out is about 23.7 hours away, give or take about 48 minutes, so the app says "around 10 am tomorrow" or "by 11 am". **How slot time drifts over a day was never measured**; the 1% is an allowance, not a measurement. It gives no time, with a reason, when there are fewer than 10 samples, a sample is nonsense, the slot time is outside 100 to 800 ms (a struggling cluster), samples disagree by more than a quarter, the slot read is over 2 minutes old or the samples over an hour, the clock runs behind the reads, the reset is more than 36 hours away, or the band is wider than two hours. It says `reached` only when the slot read from the chain is at least 32 slots (`REACHED_MARGIN_SLOTS`, about 7 seconds) past the target; an estimate that has run out before then is `any_moment`.
- **The check** is described under "The check before the device signs".

Depends on `@voxsol/solana` (its decoder, compute-budget allowlist, route reader and observation types) and zod. Bundle cost on top of an app that already has Kit, the program clients and zod (rolldown 1.3.4, minified, browser, 7 Dec 2026): 49.6 KB (15.6 KB gzipped) for everything; the check alone 16.4 KB (5.7 KB gzipped), the route reader and its Borsh schema included.

## What each plan costs

Every transaction carries `SetComputeUnitLimit` and `SetComputeUnitPrice`. All run on the program in the tests and leave the state the reader then reports.

| Plan                                                                   | Transactions | Signer | Bytes                        |
| ---------------------------------------------------------------------- | ------------ | ------ | ---------------------------- |
| `planSetup`, beta: 3 tokens; 3 contacts in USDC and USDT; 2 pay totals | 3            | main   | 939 / 741 / 1,101            |
| `planSetup`, 3 tokens; 3 contacts in USDC                              | 2            | main   | 939 / 1,198                  |
| `planSetup`, 2 tokens; 2 contacts in USDC and USDT                     | 2            | main   | 939 / 1,230                  |
| `planSetup`, 1 token; 3 contacts in USDC and USDT                      | 2            | main   | 1,156 / 1,101                |
| `planSetup`, 1 token; no contacts (no pay role yet)                    | 1            | main   | 1,156                        |
| `planTrade`, the stand-in swap, pools in one lookup table              | 1            | device | 470                          |
| `planTrade`, a 33-account `route_v2`, pools in one lookup table        | 1            | device | 563 (1,366 without: refused) |
| `planPay`                                                              | 1            | device | 450                          |
| `planRefillPark`                                                       | 1            | main   | 306                          |
| `planRefillRewrite`, trade role, 3 tokens                              | 1            | main   | 811                          |
| `planRefillRewrite`, pay role, 6 contact entries and 2 totals          | 1            | main   | 1,171                        |
| `planReplaceDevice`, both roles and the new device's float             | 1            | main   | 441                          |
| `planTopUpFloat`                                                       | 1            | main   | 269                          |
| `planStopAi`, by the root                                              | 1            | main   | 334                          |
| `planStopAi`, by the device                                            | 1            | device | 366                          |
| `planMoveHome`: USDC, USDT, both accounts closed, unwrap SOL, the SOL  | 1            | main   | 712                          |
| `planStopAndHome`: both, together                                      | 1            | main   | 762                          |

A refill is two main-wallet approvals with a gap between them; a setup is up to three. Whether Privy's 2-minute MFA window covers them with one passkey approval is untested (below).

## The race-free refill (built), and what it does not bind

The spike found that a rewrite is not race-free and proposed two ways out: an on-chain check of the counters with a Lighthouse assertion, or "remove the role, read what is left, add it back". **The second does not work:** RemoveAuthorityV1 deletes the role's bytes, counters included (`plan-refill.test.ts`), so after the removal nothing on chain says what was left, and a read before the removal races the device as a rewrite does. The refill parks the role instead, with Swig alone:

1. `planRefillPark`: `ReplaceAuthorityV1` gives the role the main wallet's key. From the moment it lands the device cannot spend through it (refused with 3005), and its counters stay in the account.
2. Read the account, then `planRefillRewrite` (it refuses a read in which the role is not parked, or in which the rest of the allowance does not match the preset): one main-wallet transaction that checks on chain that the role is still parked (an empty `SignV2` signed by the main wallet as that role: it fails with 3005 if the role's key has changed, and with 12 if the role is gone), rewrites it (`UpdateAuthorityV1`, replace-all) with the new totals, and hands it back to the device (`ReplaceAuthorityV1`). The role id is kept.

`rule: 'reset'` writes the new totals (a new period, sized by `sizeTotals`); `rule: 'tighten'` writes the lower of the new total and what was left.

**Exactly what this binds, and what it does not.** The on-chain check asserts only that the role exists and holds the main wallet's key when the rewrite runs. It asserts nothing about the role's counters or actions. So:

- A rewrite built from a read taken before the role was handed back is refused (tested: of two rewrites from one read, the second fails at its check and the device's spending stands).
- If, between the read and the rewrite, another tab hands the role back, the device spends, and a third transaction parks it again, the check passes and the rewrite writes totals from the old read. With `tighten`, that hands back what the device spent in between; with `reset`, it changes nothing (the new totals do not depend on the read).
- Every rewrite hands back a full cap per window (a full daily cap per token on the trade role, a full cap per contact on the pay role), whatever was spent today: Swig requires a new recurring limit's counter to be full.
- **Swig offers no way to bind the rewrite to the counters read.** Its only state-dependent refusal is the replace-all path's re-check of existing actions, which tells "never spent since the last rewrite" from "spent", not "spent exactly this much"; no Swig instruction compares account bytes, and no spend the parked role could make (Jupiter only, through `SignV2`) can assert a total without moving tokens. Binding to the counters needs an assertion program (Lighthouse), which is not built.

**The rule for callers:** one refill at a time per user, held by the browser (a Web Locks lock, `navigator.locks`, named for the user, held from the park to the hand-back) and by the server (one refill in flight per user, refused otherwise). An abandoned refill leaves the role parked: hand it back unchanged with `planReplaceDevice` (the same device's key).

## The check before the device signs

`checkAllowanceTransaction(tx, expected)` takes a transaction decoded by `@voxsol/solana`'s `decodeTransaction` (lookup tables read over the browser's own connection) and what the user approved, and refuses everything but exactly that, with one reason from `ALLOWANCE_REFUSALS`:

- the approval itself is well formed: real addresses, a role other than the root, an amount, a maximum input and a minimum output above zero, two different tokens for a swap (`invalid_approval`);
- the device key is the fee payer and the only signer (`fee_payer`, `extra_signer`);
- beside the compute budget (checked by `@voxsol/solana`'s allowlist; a priority fee over the approved most is `fee_too_high`), exactly one Swig instruction (`unexpected_instruction`, `swig_instruction_count`);
- it is `SignV2` (`not_sign_v2`) and parses to the last byte (`malformed_sign_v2`; stricter than Swig, which ignores bytes left over in the payload), for the user's Swig account and wallet address and the approved role (`wrong_swig`, `wrong_wallet`, `wrong_role`), authenticated by a signer, which can only be the device key;
- inside it, exactly one instruction (`inner_count`) for the role's one program (`inner_program`), naming neither the device key nor the Swig account (`inner_names_device`: SignV2 passes the outer signers' signatures on to inner calls, by design, per Swig's source);
- a payment is one 10-byte `TransferChecked` of the approved token and decimals and exactly the approved amount, from the allowance's own token account, to the contact's associated token account derived from the contact's wallet, by the wallet address;
- a swap is one of Jupiter's v2 exact-in routes (`route_v2`, `shared_accounts_route_v2`), read to the end of its route plan, spending for the wallet address from its own input-token account, **delivering to the allowance's own output-token account** (Swig cannot bind this; this is where it is bound), with Jupiter's fixed accounts, an input no more than approved, no platform or positive-slippage fee, and an on-chain minimum at least the approved one.

Then **`checkAllowanceOutcome(observed, expected)`** checks what a simulation says happens, over `@voxsol/solana`'s `ObservedChange` (made by its `observeChange` with the allowance's wallet address as the wallet, from the browser's own reads and its own simulation; the RPC call is the screens lane's). It passes only if nothing the allowance holds changes owner, delegate or close authority (`authority_changed`), none of its accounts closes (`account_closed`) and no rent moves (`unexpected_movement`); the device key pays the fee and loses no more than one signature's base fee plus the approved priority fee (`fee_payer`, `fee_too_high`); a payment takes exactly the amount from the allowance's account and puts exactly the amount in the contact's (`wrong_amount`); a swap's input account drops by at most the approved input and its output account rises by at least the approved minimum (`input_too_high`, `output_too_low`); no other account of the allowance drops, in tokens or lamports (`unexpected_movement`); and every account it needs was observed (`account_not_observed`).

The tests hold one passing transaction for each and change one field at a time: 26 changes of a payment and 28 of a swap, each refused with its own reason, plus malformed approvals. A payment the static check passes is then run on the program, observed, and passed by the outcome check, and the contact's account rose by exactly the amount (`outcome.test.ts`); swaps run through the stand-in at Jupiter's address, which the static check refuses (its data is not a route), so for swaps the tests exercise the outcome check alone, including a swap whose output Swig let go to a stranger, refused as `output_too_low`.

**Removing each check.** Each check in the package was removed once and the relevant tests rerun. The first pass (75 checks) missed nine that the security review found still passed when removed: the pay window length, a counter above its cap for trade and for a contact, a recurring limit on the pay role, root actions beyond `All`, the key type, a second rent claimer, the action boundary, and `TransferChecked`'s length. Each now has a test. The second pass covered 117 checks, those nine and every check added since among them, and no check could be removed without a test failing. The key type check is kept, with a test on an edited read: `state.ts` already reports other key types with no key, so on a real read it is belt and braces.

The route reader is `@voxsol/solana`'s (`@voxsol/solana/swap`: `parseRouteArgs`, `ROUTE_ACCOUNTS`, `guaranteedOutput`, `JUPITER_EVENT_AUTHORITY`; `identifyInstruction` from `@voxsol/solana/check`), the one the main wallet's swaps use, so there is one parser of Jupiter's routes. What differs from the main wallet's binding (`bind-route.ts`): the fee rule here is stricter (no platform fee at all, where the main wallet allows up to the routing fee the user was shown), JupiterZ fills are not accepted (the trade role allows only Jupiter's aggregator), and the allowance's own token accounts come from its wallet address, not the user's.

## For the screens lane: what it must not do

From the security review of this library. The screens lane must not:

- **sign server-built bytes for any main-wallet Swig transaction.** Build setup, refill, new device, Stop AI and Move home in the browser from local inputs: this device's own key, a random id from `crypto.getRandomValues`, the app's own mint list, prices rounded up and bounded, contacts from the signed book; preview from the plan's effects, never from text.
- **build `expected` from server data.** The Swig account and the role id come from the browser's own read of the chain and `matchesPreset`; the minimum output from what the user heard; the contact from the signed book; the priority-fee ceiling from the app's own constant.
- **sign anything but the checked message bytes**, or sign while `matchesPreset` fails, while either check refuses, or while the Swig program data's deployment slot differs from the pin in `swig-live.json`.
- **run two refills at once** (above).
- **leave a half-finished setup unrecovered:** if a setup transaction fails, read the chain, run `matchesPreset`, and either finish the missing roles or Stop AI and Move home; never leave funds in an allowance whose roles do not match.

**Before the first rupee:** a mainnet-fork run of real Jupiter routes of both kinds (`route_v2` and `shared_accounts_route_v2`) through `planTrade`, both checks and a simulation, with the actual balance changes compared to what the checks passed; the library's tests on the live program, with the browser pausing the AI when the program changes; and an outside review of the check, the refill and Swig's `sign_v2.rs` at the deployed commit.

## What the tests establish

Run with `pnpm --filter @voxsol/allowance test`. Every refusal is asserted with the program that failed first (read from the logs, so Swig's error 12 is not mistaken for the token program's 12) and its exact error. Nothing depends on time or machine speed: slots are set by the test, the clock is passed in.

| File                      | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lifecycle.test.ts`       | One allowance from `planSetup` through a trade, a payment, a refill, a new device, Stop AI from the device, and Move AI funds home, every step a plan run on the program and the reader and `matchesPreset` checked after each.                                                                                                                                                                                                               |
| `plan-setup.test.ts`      | The beta configuration in three transactions and smaller ones in two or one, with balances, the rent claimer, the roles and the sized totals read back; inputs that do not add up refused.                                                                                                                                                                                                                                                    |
| `plan-trade-pay.test.ts`  | Swaps and payments land; Swig refuses one over the window cap, over a contact's cap, to anyone else, and over the pay role's total; `/build` setup other than reopening the allowance's own account, a cleanup, other instructions, another program and another signer are refused before anything is signed; a 33-account route fits with a lookup table and not without; past 64 accounts is refused.                                       |
| `plan-refill.test.ts`     | Removal deletes the counters; while parked the device cannot spend; a stale rewrite fails on chain at its check; reads that are not parked, or not the preset, are refused; `tighten` never raises a total; the pay role refills the same way.                                                                                                                                                                                                |
| `plan-stop-home.test.ts`  | Stop AI by the root; by the device, refused unless it names the rent claimer; Stop AI and Move AI funds home in one transaction, everything home; nothing to move.                                                                                                                                                                                                                                                                            |
| `plan-device.test.ts`     | Topping up the float; a new device that is the main wallet, or taking over the root, refused.                                                                                                                                                                                                                                                                                                                                                 |
| `preset.test.ts`          | `matchesPreset` passes what was set up and names each difference, made on the program by the root where the program allows it (the contact-account attack, a 1-slot pay window, a recurring limit on the pay role, a trade role for another program) and on an edited read where it does not (counters above their caps, other key types, a root with more than `All`).                                                                       |
| `state.test.ts`           | The tail the program wrote is read; a second rent claimer and an entry past the end are refused.                                                                                                                                                                                                                                                                                                                                              |
| `check-pay.test.ts`       | The payment mutation table, the passing payment landing, a Swig instruction other than SignV2, and a byte out of place.                                                                                                                                                                                                                                                                                                                       |
| `check-trade.test.ts`     | The swap mutation table, both route kinds passing through a lookup table, accounts read from the browser's table rather than the server's, and malformed approvals.                                                                                                                                                                                                                                                                           |
| `sign-v2-decode.test.ts`  | `decodeSignV2` reads back what the builder wrote, resolves accounts as Swig does, and refuses every malformed length, index and trailing byte.                                                                                                                                                                                                                                                                                                |
| `clock.test.ts`           | The time band for measured slot times, how it narrows and widens, and every case in which no time is shown.                                                                                                                                                                                                                                                                                                                                   |
| `outcome.test.ts`         | `checkAllowanceOutcome` over balance changes observed from real runs: a checked payment followed to the contact's account, swaps within and beyond the approval, a swap whose output Swig let go to a stranger, another token leaving, a fee over the approved one, and every other refusal.                                                                                                                                                  |
| `create.test.ts`          | One main-wallet transaction creates the Swig, three token accounts (wrapped SOL, USDC, USDT), funds them and the device key's fee float. Measures each role's size by tokens and contact entries, both roles together (up to which sizes they fit in one transaction), and small roles inside the setup transaction. Rent recorded.                                                                                                           |
| `trade-role.test.ts`      | Role 1 swaps through the program at Jupiter's address within its caps; the token that leaves is charged, the one that arrives is not; buying and selling are both capped (by the input token); over the window cap, a token with no cap, and any other program (even the token program) are refused; the swap's output may go to a stranger's account. A second recurring limit for one token is refused.                                     |
| `hostile-program.test.ts` | The program at Jupiter's address, holding the wallet's signature through the trade role, tries to move SOL out of the wallet, take over the wallet address, approve a delegate, change a token account's owner, close an empty token account and the wrapped-SOL account, and move an uncapped token: all refused by Swig. It can move a capped token to any account, up to the cap.                                                          |
| `windows.test.ts`         | Windows are fixed, aligned to slot 0; a full cap just before a boundary and another just after it both pass; no refill on the boundary slot itself; the total stops spending whatever the window says; the root's update refills the total and restarts the window. Over a 60-step walk, `src/windows.ts` predicts every accept, every refusal and its cause (window or total), and the counters.                                             |
| `refill.test.ts`          | Swig's partial updates (add actions, remove by type, remove by index) work on a trade role that has never spent and are refused once it has; only replace-all refills the total, and it hands back a full daily cap at once. A pay role that has spent can still gain a contact by a partial update, keeping its counters.                                                                                                                    |
| `pay-role.test.ts`        | Role 2 pays only its three contacts, each with its own cap; a fourth address, over the cap (in one transfer or split across two), a token with no limit, setting an authority, setting a delegate, a burn and a close are refused. `TransferChecked` counts like `Transfer`. Contact windows are rolling, not fixed. The role needs `Program(Token)` besides its destination limits, and can carry a total per token across all its contacts. |
| `device-limits.test.ts`   | The device key cannot add a role, raise its own cap, remove another role (after Swig has authenticated it), withdraw SOL or tokens to itself, close the wallet, close a token account, add an authorization lock, name a rent claimer, or sign as the root. Nobody can remove the root, the root included. It **can** remove its own roles.                                                                                                   |
| `rent-claimer.test.ts`    | Without a claimer the device keeps the rent of roles it removes; the claimer is set once by the root and never changed; with it, the device's removal sends the rent to the main wallet and is refused if it omits the claimer; the root's removal still works.                                                                                                                                                                               |
| `stop-and-home.test.ts`   | Stop AI: one root transaction removes both roles; the device can then do nothing. Move AI funds home: one root transaction moves USDC, USDT and a fourth token home, unwraps SOL and moves the SOL; also fits together with Stop AI.                                                                                                                                                                                                          |
| `replace-device.test.ts`  | Both ways of moving to a new device, and that the device cannot rotate its own key.                                                                                                                                                                                                                                                                                                                                                           |
| `sizes.test.ts`           | A 33-account route over real-sized accounts and three lookup tables, wrapped in SignV2, fits and runs; without tables it does not; wrapped routes fit up to 59 accounts, where the 64-account limit stops them, not bytes.                                                                                                                                                                                                                    |
| `budget.test.ts`          | Per-token totals sized from prices stay under the cap after every price rises by the headroom, and use the room they are given; with 40/40/20 shares, SOL alone can rise 62.5% before the cap breaks.                                                                                                                                                                                                                                         |
| `encoding.test.ts`        | `CreateV1` and an action list with every limit type match Swig's own SDK byte for byte; decoding round-trips; the presets refuse a fourth contact and a duplicate token.                                                                                                                                                                                                                                                                      |

## The program tested, and the program on mainnet

The committed fixture is Swig's latest published release. The spike's 68 tests passed against the 1 Dec live build, and the library's 168 tests at `398f4bd` against the 7 Dec build (`test:live`, run by the coordinator; this lane used no network). The tests added since have not been run against it. Neither binary is the other.

|                                     | Published release `upgrade-11-c64127837995`                         | Live on mainnet, read 7 Dec 2026 (slot 478,662,423)                                                                 |
| ----------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Source                              | commit `c641278` (5 Nov 2026), still the head of Swig's main branch | unknown: matches neither release binary checked (`upgrade-11`, `upgrade-7`); OtterSec has no verified source for it |
| Executable hash                     | `067f0e9f206869a4df8a3bb8fd9a81cc6d32c33b1741acca657230d5439dd27f`  | `9c882628e3e5846a91015e4574aa3d2d833fa15423615281ce692a45338b0dba` (was `b84131464fad…` until 7 Dec)                |
| Code size (trailing zeros removed)  | 436,049 bytes                                                       | 449,689 bytes (was 440,209)                                                                                         |
| Deployment slot in the program data |                                                                     | 478,660,419 (7 Dec 16:49:33 UTC, an `Upgrade`); before it, 478,415,761 (7 Dec 02:21 UTC, an `ExtendProgram`)        |
| OtterSec                            | verified at 17:14 UTC on 9 Nov, after the 9 Nov upgrade             | `is_verified: false` at about 17:00 UTC on 7 Dec, with the new hash on chain                                        |

- Program `swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB`, program data `Bb6gN8CtkMXf7cfXKnWysmdBg5B8EZfP5kus5TsyH5Es`, upgrade authority `8o2ZThbZ5Bky4RcPVBYjyWuzVtqfwfqPMbsboTkFf3aQ` (a Squads vault).
- Successful writes to the program data since 28 Sep 2026 (failed attempts excluded: 10 on 28 Sep, and one earlier, on 13 Aug): 15 upgrades through Squads (four on 28 Sep; 30 Sep; 2, 20, 21, 22 and 29 Oct; 4, 9 and 16 Nov; 1 Dec; 7 Dec at 16:49 UTC) and 5 `ExtendProgram` calls (three on 28 Sep, 5 Nov, 7 Dec at 02:21 UTC). The 7 Dec extension was followed by an upgrade about 14 hours later. Release `upgrade-11` is the build OtterSec verified at 17:14 UTC on 9 Nov, minutes after the 9 Nov upgrade; the 16 Nov, 1 Dec and 7 Dec builds have no release, and Swig's main branch is still at `c641278`.
- **The pin** (`swig-live.json`) was moved to the 7 Dec 16:49 build by this lane's builder at the coordinator's request, on 7 Dec 2026, on this evidence: the coordinator's `test:live` run at 16:57 UTC read the new hash and slot and passed all 168 tests of `398f4bd` against the binary; the builder recomputed the hash from the binary that run dumped (SHA-256 of its 449,689 bytes after trailing zeros); OtterSec showed it unverified at about 17:00 UTC.
- The release binary and the live builds behaved the same in every test run against both (the spike's 68 against the 1 Dec build; the library's 168 at `398f4bd` against the 7 Dec build). That says nothing about code paths those tests do not reach.
- License: AGPL-3.0, copyright Anagram Ltd. The committed fixture is the release because its corresponding source is public; the live binary's source is unknown, so VoxSol could not meet the AGPL's source offer for it and does not commit it. Notice, license text and a question for a lawyer are in `test/fixtures/README.md`.

### Watching for upgrades

`pnpm --filter @voxsol/allowance test:live` (`scripts/live.ts`) reads the program and its program data from a public RPC (`SWIG_LIVE_RPC`, by default `https://api.mainnet-beta.solana.com`; keyless, no `Origin` header), prints the executable hash and deployment slot against those pinned in `swig-live.json`, runs the whole suite against the live binary, and exits non-zero if either changed or a test failed. `.github/workflows/swig-live.yml` runs it daily and on demand, apart from the main CI job. GitHub runs schedules only on the default branch, so the daily run starts once v2 is merged to `main`; until then, start it by hand. Transient failures (no response, a rate limit, a server error) are retried three times with pauses of 5, 15 and 30 seconds. Exit 1 means the program changed or a test failed against it; exit 2 means the program could not be read at all, so nothing is known; the job summary says which. When it reports a change: pause the AI, read what changed, rerun, and update `swig-live.json` in the same commit as any test changes.

**Nothing pauses the AI automatically yet.** The job only reports. The app-side switch (the plan's "one switch that pauses all AI actions") must, when this job reports a changed program, stop the server from proposing or preparing any allowance transaction, and make the browser refuse to sign any `SignV2` with the device key, until a person has reviewed the change and the job passes against the new pin. The browser can check this on its own, without trusting the server: read the Swig program data's deployment slot through its own RPC connection before each device signature and refuse if it differs from the pinned one. The passkey paths (Stop AI, Move AI funds home) must stay available while paused.

## The Swig configuration for each role

All keys are Ed25519 (authority type 1). Amounts are base units. Each action is an 8-byte header plus its data.

| Role     | Key         | Actions                                                                                                                                                                                                                                      |
| -------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0, root  | main wallet | `All`                                                                                                                                                                                                                                        |
| 1, trade | device key  | `Program(JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4)` (40 bytes); then for each beta token, with wrapped SOL (`So111…112`) standing for SOL: `TokenRecurringLimit(mint, window, per_window)` (72) and `TokenLimit(mint, total)` (48)        |
| 2, pay   | device key  | `Program(TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA)` (40); then for each contact and token: `TokenRecurringDestinationLimit(mint, contact's token account, per_window, window)` (104); then for each token: `TokenLimit(mint, total)` (48) |

Never give the device roles `All`, `AllButManageAuthority`, `ManageAuthority`, `ProgramAll`, `ProgramCurated`, `CloseSwigAuthority`, `ReplaceAuthority`, `ManageAuthorizationLocks` or any SOL limit. With no SOL limit, the trade role cannot move native SOL at all: a program it allows was refused when it tried (`hostile-program.test.ts`). SOL trades use a standing wrapped-SOL account that only the root wraps and unwraps. `tradeRoleActions` and `payRoleActions` in `src/presets.ts` build these lists; `matchesPreset` refuses anything else.

The rent claimer lives after the roles, in the account's tail: entries of an 8-byte header (kind, version, value length, 4 reserved bytes) and a value; the claimer is kind 1 with a 32-byte address (`state/src/tail` in Swig's source). It can be set before any role exists, and adding roles keeps it.

## How limits and windows really behave

- **What counts:** only tokens leaving token accounts the wallet address owns, per mint, measured as balance drops around each instruction Swig runs. Arrivals are not counted and do not offset earlier spending. Selling SOL is charged to the wrapped-SOL limit; buying SOL with USDC is charged to USDC. Any outflow of a mint the role has no limit for is refused.
- **Where it goes is not checked** on the trade role, and Swig has no way to check it. No Swig action looks at what arrives anywhere. Destination limits match only a direct token transfer out of the wallet, so on the trade role they would refuse swaps altogether rather than pin a swap's output to the wallet's own accounts. The only stronger option is a program-exec authority with a guard program of VoxSol's own that checks the outputs, which is out of scope for December. The browser's check binds the output to the allowance's own account before the device signs; a stolen device key skips that check, so it, or a hostile route, can still move each capped token anywhere, up to its cap, and the caps are the bound.
- **Fixed windows** (trade role, `TokenRecurringLimit`): a spend at slot `s` refills the cap when `s - last_reset > window`, then sets `last_reset = floor(s / window) * window`. Windows are aligned to slot 0, not to the first spend, and the refill happens only when someone spends. Up to twice the cap can go out across a boundary.
- **Rolling windows** (pay role, `TokenRecurringDestinationLimit`): the same refill test, but `last_reset` becomes the spend's own slot.
- **The total** (`TokenLimit`) only goes down. When a role has both, both are charged, the total first.
- **One recurring limit per token per role.** A second `TokenRecurringLimit` for the same mint is refused when the role is added (error 1016).
- **Changing the trade role once it has spent rewrites all of it.** Swig runs all three partial updates (add actions, remove by type, remove by index) through its replace-all path, which re-checks every action already in the role as if it were new. A trade role's daily limit (`TokenRecurringLimit`) passes that check only if its counter equals its cap and its `last_reset` is 0, so once the trade role has spent, only a full rewrite works, and the rewrite hands back a full daily cap even if today's was spent. Refilling the total, tightening a cap and adding a token all go this way. The daily cap is therefore soft around refills and window boundaries; the total is the real bound; and a rewrite that tightens must set each total to what is **left**, never to the original, or a tightening would refill the budget.
- **The pay role is different.** Its contact limits (`TokenRecurringDestinationLimit`) accept any counter at or below the cap, so partial updates keep working after it has spent, and the counters already there are kept: adding a contact to a pay role that has spent left the first contact's counter where it was (`refill.test.ts`).
- **A rewrite is not race-free on its own.** Approving with the passkey takes seconds. Anything the device spends between reading what is left and the rewrite landing goes back into the total. Removing the role first does not help: removal deletes the counters (`plan-refill.test.ts`). Parking the role does (above, built). The other way out, a Lighthouse assertion on the account's bytes before the rewrite, would save one approval but needs Lighthouse's program as a second third-party fixture; it is not built.
- **Window length is in slots, not hours.** Mainnet slots averaged 213 ms on 7 Dec 2026 (`getRecentPerformanceSamples`, 30 samples, 208 to 218 ms), so 432,000 slots is 25.6 hours and a 24-hour window is 405,634 slots (`windowSlots(24, 213)`). If slot times change, every window drifts; `estimateSlotTime` shows how far.
- **Errors:** window cap spent: Solana's built-in `InsufficientFunds` from Swig; total spent: 3011; contact cap spent: 3032; nothing allows it: 3006; authority or delegate changed: 43; wallet address taken over: 71; another role managed without permission: 3010; wrong or missing signer (including a parked role): 3005; role gone: 12; rent claimer missing: 61. All from Swig; map them to the app's own words.

## Keeping the whole allowance under ₹2,000

Swig caps each token in its own units and knows no prices, so "₹2,000 across all tokens" cannot be expressed on-chain. VoxSol sizes one total per token so their sum stays under the cap, with headroom for prices to rise before the next refill: `total = cap × share ÷ (1 + headroom) ÷ price`, rounded down (`sizeTotals` in `src/budget.ts`). A round trip (USDC to SOL and back) draws on both totals, so the sum of the totals at their prices bounds what can leave.

Worked example (`budget.test.ts`): cap ₹2,000, headroom 25%, prices SOL ₹12,000, USDC ₹84.50, USDT ₹84.40, shares 40%, 40%, 20%:

| Token | Total                              | Worth today | Worth after a 25% rise |
| ----- | ---------------------------------- | ----------- | ---------------------- |
| SOL   | 0.0533 SOL (53,333,333 base units) | ₹640        | ₹800                   |
| USDC  | 7.57 USDC (7,573,964)              | ₹640        | ₹800                   |
| USDT  | 3.79 USDT (3,791,469)              | ₹320        | ₹400                   |
| Sum   |                                    | ₹1,600      | ₹2,000                 |

**The real bound.** With shares of 40/40/20 and flat stablecoins, SOL's total is worth ₹640 of ₹1,600 today, so the cap breaks if SOL rises more than 62.5% before the next resize (`budget.test.ts`). On top of the totals: each rewrite mid-month gives back the daily caps (a full daily cap per token at once). Callers must round prices **up** (a price rounded down sizes a total larger than is safe). Resize at each refill. Stablecoins barely move, so a lower headroom for them is reasonable; SOL needs the full one.

**The pay role carries its own totals.** Without one it holds only per-contact caps per window, so over a month it could move up to one cap per contact entry per window, bounded in the end only by what the allowance holds. `planSetup` gives it a `TokenLimit` per token, sized by `sizeTotals` in the same call as the trade role's, so the shares of both roles together are at most 100% of the cap. The beta example in the tests: shares SOL 30%, USDC 25% and USDT 15% for trading, USDC 20% and USDT 10% for payments.

## Sizes found by the spike

Serialized v0 transaction size against Solana's 1,232-byte limit; accounts against the 64-account limit. Every transaction includes `SetComputeUnitLimit` and `SetComputeUnitPrice` (52 bytes, one account), as real sends do. LiteSVM runs oversized transactions that no validator would accept, so the harness enforces the byte limit itself and Kit enforces the account limit. These are the spike's measurements with the raw builders; the plans' own sizes are in "What each plan costs".

| Transaction                                                                                 | Signer | Bytes                                           | Accounts |
| ------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------- | -------- |
| Setup: Swig, 3 token accounts, wrap SOL, move USDC, fund the device                         | main   | 840                                             | 17       |
| Trade role alone, 1 / 2 / 3 tokens                                                          | main   | 501 / 621 / 741                                 |          |
| Pay role alone, 1 / 2 / 3 / 6 contact entries                                               | main   | 485 / 589 / 693 / 1,005                         |          |
| Both roles: 1 token and 1 entry / 2 and 2 / 3 and 1 / 3 and 2 / 3 and 3 / 2 and 4 / 1 and 6 | main   | 702 / 926 / 942 / 1,046 / 1,150 / 1,134 / 1,222 |          |
| Both roles: 3 tokens and 4 or 6 entries / 2 tokens and 5 entries                            | main   | too large                                       |          |
| Setup plus trade role, 1 / 2 tokens                                                         | main   | 1,057 / 1,177                                   |          |
| Setup plus pay role, 1 / 2 entries                                                          | main   | 1,041 / 1,145                                   |          |
| Setup plus both roles, 1 token and 1 entry                                                  | main   | too large                                       |          |
| Swap through the trade role (stand-in, 7 accounts)                                          | device | 560                                             | 12       |
| Stop AI: remove both roles                                                                  | main   | 332                                             | 5        |
| Move AI funds home: 3 tokens, unwrap SOL, SOL, with 3 idempotent token-account creations    | main   | 832                                             | 18       |
| Stop AI and move home together                                                              | main   | 880                                             | 18       |
| New device, the plan's way: remove both roles and add the trade role                        | main   | 789                                             |          |
| New device with `ReplaceAuthorityV1` on both roles                                          | main   | 360                                             |          |
| 33-account route with three lookup tables, bare                                             | main   | 500                                             | 35       |
| The same route wrapped in SignV2                                                            | device | 615                                             | 38       |
| The same, wrapped, without lookup tables                                                    | device | 1,474: too large                                |          |

**Rent** (refundable): config account 1,178,560 lamports at creation (104 bytes), 7,071,360 with a 3-token trade role and a 6-entry pay role; wallet address 650,240; each token account 1,488,440. With three token accounts and those roles: about 0.0122 SOL, plus the device's 0.01 SOL float. Removing both roles frees 5,892,800 lamports. These match mainnet's `getMinimumBalanceForRentExemption` on 7 Dec 2026. The rent claimer (40 bytes) and the pay role's two totals (96 bytes) add a little more, not measured here.

**Compute** (stand-in figures, not a real route's): moving funds home used under 100,000 units. Around a 33-account route whose writable accounts hold real-sized data (tick arrays of about 10 KB, pool states, vaults, oracles), SignV2 added about 19,500 units (22,611 wrapped against 3,151 bare); the pool accounts' sizes barely matter, because beyond the wallet's own accounts Swig hashes only accounts its signers control. A real Jupiter route's own compute, often 100,000 to 400,000 units, comes on top: the caller sets `planTrade`'s limit to Jupiter's suggestion plus SignV2's share, with margin (about 25,000 units).

## Can a Jupiter `/build` swap be wrapped?

Yes, with room to spare. Wrapping cost 115 bytes in the test: about 50 in the instruction (SignV2's 8-byte header and a second, compact list of the route's account indexes) and the rest for accounts the bare swap does not have (Swig's program id, the config, and the wallet address as an account separate from the signer), less Jupiter's id, which moves into a lookup table. The route's accounts move into SignV2's account list, so lookup tables keep working: pools, vaults, oracles and even Jupiter's program id (now only an account of SignV2, not the program invoked) can come from Jupiter's tables. No table can hold the device key (a signer) or the Swig program (invoked); Jupiter's tables will not hold the user's own accounts (the wallet address, its token accounts, the Swig config), which the tests keep outside them. A 33-account route came to 615 bytes with three tables; the largest route that fits is 59 accounts, where the 64-account limit binds before the byte limit. Without lookup tables the same route is 1,474 bytes.

`planTrade` applies the conditions for this to hold with the real Jupiter: `/build` with `wrapAndUnwrapSol=false` (a cleanup instruction is refused), every token account opened at setup (the only setup instruction it accepts is Jupiter's idempotent reopening of one of the allowance's own accounts, which it drops), nothing else returned, no signer but the wallet address, the caller's compute budget outside the wrapper, and only the swap instruction inside it.

## Swig's TypeScript SDK and Kit 8

`@swig-wallet/kit` 3.0.0 (3 Nov 2026, Apache-2.0, the latest) depends on `@solana/kit` `^2.1.0`, and so do `@swig-wallet/lib` and `@swig-wallet/coder`. Version 3.0.0's source is not in the public `swig-ts` repository, whose main branch is at 2.1.0.

- **Directly:** no. Installing it adds Kit 2.3.0 next to our 8.6.0. Its instruction objects have the same shape as Kit 8's at runtime (they ran through Kit 8 and LiteSVM unchanged), but its types are Kit 2's (`IInstruction`, `IAccountMeta`), so every handoff needs a cast.
- **Forcing Kit 8 with a pnpm override:** create, add, sign and remove ran at runtime against Kit 8.6.0. But its type declarations import names Kit 8 no longer has, so they silently become `any`. Untested beyond those four calls.
- **Bundle cost** on top of a Kit 8 app (esbuild 0.27.7, minified, browser): the SDK adds 198 KB (42 KB gzipped) with its own Kit 2 copy, or 171 KB (34 KB gzipped) with Kit 8 forced. The spike's builders added 9 KB (3 KB gzipped); the whole library now adds 49.6 KB (15.6 KB gzipped), and the SDK would have covered none of the plans, the reader or the check.
- **Building by hand:** the action encoders and decoder, CreateV1, AddAuthorityV1, RemoveAuthorityV1, UpdateAuthorityV1 (replace-all form), ReplaceAuthorityV1, SetRentClaimerV1, SignV2 with its compact instruction format and its decoder, and a reader for the config account and its tail. Swig's `program/idl.json` is not enough to do this from: it lists each instruction's accounts but no arguments, gives the discriminator as a u8 where the program reads a u16, and marks the config account as a signer on AddAuthorityV1, which it is not. The layouts here come from the Rust structs in `program/src/actions`, `state/src/action` and `state/src/tail`. The LiteSVM tests are the proof that each layout is right, and `encoding.test.ts` matches the SDK byte for byte.

## Surprises

1. The live program changes about weekly without a release: extended on 7 Dec at 02:21 UTC and upgraded the same day at 16:49 UTC.
2. No daily-plus-monthly: one recurring limit per token per role.
3. The device key can remove its own roles: Stop AI on the device can be immediate and on-chain, with no passkey; the passkey path stays for a lost device.
4. Without a rent claimer, freed rent goes to whoever pays the removal, here the device key.
5. The beta configuration (6 contact entries) needs three setup transactions; both roles fit together only with at most 3 entries for 3 tokens, 4 for 2, or 6 for 1.
6. Contact limits name the contact's token account, not their wallet. VoxSol derives it (the associated account) from the contact's wallet everywhere, so a contact book entry cannot carry someone else's account; a contact needs that account for each token before the AI can pay it, and if they close it, payments fail until it is opened again.
7. Contact windows are rolling while trade windows are fixed; the same "per day" behaves differently on the two roles.
8. LiteSVM accepts oversized transactions; size has to be checked by the test, as here.
9. The trade role does not and cannot bind where a swap's output goes.
10. Once the trade role has spent, any change to it is a full rewrite that refills the daily caps and can race the device.
11. Removing a role deletes its counters, so the spike's "remove, read what is left, add back" refill cannot read what was left. Parking the role on the main wallet's key keeps them, and costs no third-party program.
12. SignV2 passes the outer signers' signatures to the instructions it runs, by design ("Intentionally no restricted keys" in Swig's `sign_v2.rs`); Swig snapshots signers' lamports around the calls. The browser's check refuses any inner instruction that names the device key.
13. Swig ignores bytes left in a SignV2 payload after its instructions; `decodeSignV2` refuses them.

## What this means for the plan

- **"MCP can tighten limits but never loosen them" cannot be enforced on-chain for the trade role.** Every change to a trade role that has spent is a full rewrite, which restarts the daily window, and VoxSol's server holds no key that could make the change anyway. So tightening through MCP has to be a server-side rule: the server refuses proposals above the tighter limit, and the on-chain caps stay the outer bound until the user rewrites them with the passkey (`planRefillRewrite` with `rule: 'tighten'`).
- **Removing the roles is the only on-chain change that never loosens anything**, so Stop AI is unaffected: from the device (self-removal) or with the passkey.
- The pay role's contact limits can be changed in place, but the same server-side rule should apply to keep one model for both roles.
- A refill takes two passkey approvals and a gap in which the parked role is off (the other role keeps working). A user can always hand the role back unchanged with `planReplaceDevice` (the same device's key) if they abandon a refill.
- A user with no signed contacts gets no pay role at setup. Adding one later is an `AddAuthorityV1` by the root; there is no plan for it yet.

## What an outside reviewer should look at first

1. **The check** (`src/check/`): that `decodeSignV2` resolves inner accounts exactly as Swig's `InstructionIterator` does (`instructions/src/lib.rs`), that `@voxsol/solana`'s route positions and discriminators match Jupiter's on-chain IDL, and that `checkAllowanceOutcome` reads `ObservedChange` as `observeChange` builds it. These checks are the only thing that binds a swap's output to the allowance; they run in the browser, so they protect against a hacked server, not a stolen device key.
2. **The refill** (`src/plan/refill.ts`): parking with `ReplaceAuthorityV1` to the main wallet's key, the empty `SignV2` as an on-chain "still parked" check, and what it does not bind (the counters read; two refills at once).
3. `program/src/actions/sign_v2.rs` at the deployed commit, once Swig names it: the outflow accounting (`record_token_debit`, `consume_general_token_limit`), the per-CPI destination check (`require_destination_debit`) and the signer isolation guard, which are what the caps rest on.
4. Whether the trade role's missing destination check is acceptable at ₹2,000, given that a stolen device key or a hostile route can move the capped tokens anywhere.
5. `matchesPreset` (`src/read/preset.ts`): what it lets differ (counters, totals below the preset) and that it finds roles by content.
6. The upgrade process: who holds the Squads keys, its threshold, and how VoxSol learns of an upgrade before users do.

## What is still untested

- **A real Jupiter route.** The trade plan has run only with the stand-in at Jupiter's address; the check's route tests use bytes laid out as Jupiter's IDL lays them out, never executed. A real `/build` route through the trade role on a mainnet fork (Surfpool) is next, with its setup instructions, table coverage and compute.
- **A real cluster:** fees, priority, landing, blockhash expiry across setup's three transactions and the refill's two, and Swig's compute under real routes. The tests added after `398f4bd` have not been run against the live program.
- **The outcome check on a real simulation:** its tests observe real runs in LiteSVM through `observeChange`; the browser's simulation RPC (the screens lane's) and a real route's balance changes are untested.
- **The device key's storage in the browser** (a non-exportable key kept with `navigator.storage.persist()`, and what happens when iOS clears it): another lane. These functions take public keys only.
- **Whether one passkey approval can cover several transactions** (setup's three, the refill's two): Privy's 2-minute MFA window, for the Privy spike.
- **The clock against a day of real samples:** the band is built from the 7 Dec spread (208 to 218 ms) plus a 1% drift allowance; how slot time drifts over a day was never measured.
- Daily sessions (`Ed25519Session`, P1), Lighthouse assertions around the wrapped swap, Token-2022 tokens (the beta tokens are classic SPL tokens), Secp256r1 passkey authorities and sub-accounts.

## What could not be determined

- Which source the live program was built from, and what changed after `c641278`.
- Anything about Jupiter's real program: real routes, their table coverage, setup instructions, or compute. The stand-in proves what Swig checks on a program it allows, nothing about Jupiter.
- Behaviour on a real cluster: fees, priority, landing, and Swig's compute under real routes.

## Questions for Swig's team

1. Which commits built the live programs (`b84131464fad…`, deployed on 1 Dec, and `9c882628e3e5…`, deployed on 7 Dec at 16:49 UTC), and what changed in each?
2. How do integrators hear of an upgrade before it executes, and what is the signing threshold of the Squads multisig behind the upgrade authority?
3. Is "one recurring limit per token per role" permanent, or will a role be able to hold a daily and a monthly limit for one token?
4. Is there a plan to let a role bind a program's outputs to the wallet's own accounts, so a trade role could not send a swap's output elsewhere?
5. Is a role removing itself without `ManageAuthority` intended, and will it stay?
6. Will the instruction layouts stay stable for clients built by hand from the Rust structs, and will the IDL describe the arguments?
7. Will the repository get a LICENSE file?
8. Is `ReplaceAuthorityV1` to the root's own key (to park a role) and an empty `SignV2` (to check a role's key) supported use, and will they stay?

## Running

```sh
pnpm --filter @voxsol/allowance test                       # against the committed release
pnpm --filter @voxsol/allowance test:live                  # against the live program (network)
VOXSOL_SWIG_SO=/path/to/swig.so pnpm --filter @voxsol/allowance test   # against any other build
```

`test` touches no network and no real key; every key is generated per test.
