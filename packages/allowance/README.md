# @voxsol/allowance

A spike (7 Dec 2026): can Swig enforce the AI allowance that `PLAN.md` section 3 promises, and what does not work? This package holds the Swig instruction builders the tests needed, written by hand on `@solana/kit` 8.6.0, and 68 Vitest tests that run a real copy of the Swig program in LiteSVM with no network. This README is the findings document. An independent review re-ran the suite against its own dump of the live program and confirmed the findings below.

## Recommendation

**Build the allowance on Swig, with changes.** Every limit the plan needs is enforced by the program (the monthly cap in a changed form, item 2), and everything the device key, or a hostile program the trade role allows, tried outside its caps was refused, on both the published release and the program live on mainnet today. What changes in the plan:

1. **Pin and watch the binary.** The live program matches no published source: Swig's latest release is still the head of its main branch, so the live build comes from an unpublished branch. It was upgraded on 16 Nov and 1 Dec after the last verified build, and its capacity was extended on 7 Dec (02:21 UTC), which Swig's release tooling does just before an upgrade proposal. `pnpm --filter @voxsol/allowance test:live` and the daily `swig-live` workflow catch any change (below). Keep the ₹2,000 cap, and do not switch the AI back on after an upgrade until that check passes again.
2. **"Daily and monthly" becomes "daily, plus a total the passkey refills".** Swig holds one recurring limit per token per role and refuses a second. Use a daily recurring limit and a one-off total (`TokenLimit`). Once the trade role has spent, refilling the total means rewriting the whole role, which restarts the daily window and is not race-free; refill by removing the role and adding it back (below). MCP tightening becomes a server-side rule ("What this means for the plan").
3. **Replace the device with `ReplaceAuthorityV1`**, not remove-and-add: one 360-byte root transaction that keeps the role ids and the spent counters. Remove-and-add gives new ids and refills every cap.
4. **Setup is three root transactions for the beta configuration** (a trade role for SOL, USDC and USDT; three contacts each paid in USDC and USDT, which is 6 contact entries): the Swig with its token accounts and funding (840 bytes), the trade role (741), the pay role (1,005). The largest configurations that fit in two (setup, then both roles together) are 3 tokens with up to 3 contact entries (1,150 bytes), 2 tokens with up to 4, or 1 token with up to 6; paying contacts in USDC only (3 entries) gets the beta down to two. Small roles fit into the first transaction itself.
5. **Set the main wallet as rent claimer** at setup (`getSetRentClaimerInstruction`, built and tested). Without it, a device that removes its own roles keeps about 0.0059 SOL of rent the main wallet paid. With it, every removal must name the claimer, which the builder does, and it can never be changed.
6. **Size each token's total from prices** so that together they stay under ₹2,000 after a price rise (`sizeTotals`, below).

Do not adopt Swig's TypeScript SDK: these builders do the same job in 9 KB (3 KB gzipped) instead of 171 to 198 KB, and produce the SDK's bytes where the two were compared. The fallback (keep the allowance on a mainnet fork for the demo) is not needed on what this spike found; it stays the answer if Swig cannot say what is deployed.

## What the tests establish

Run with `pnpm --filter @voxsol/allowance test`. Every refusal is asserted with the program that failed first (read from the logs, so Swig's error 12 is not mistaken for the token program's 12) and its exact error.

| File                      | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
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

The committed fixture is Swig's latest published release. The same 68 tests also pass against the program live on mainnet (`test:live`). Neither is the other.

|                                     | Published release `upgrade-11-c64127837995`                         | Live on mainnet, read 7 Dec 2026 (slot 478,581,760)                                                                 |
| ----------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Source                              | commit `c641278` (5 Nov 2026), still the head of Swig's main branch | unknown: matches neither release binary checked (`upgrade-11`, `upgrade-7`); OtterSec has no verified source for it |
| Executable hash                     | `067f0e9f206869a4df8a3bb8fd9a81cc6d32c33b1741acca657230d5439dd27f`  | `b84131464fadbc0beb021eac9ad3b9237394045eb6ef6f680ea80098da0906de`                                                  |
| Code size (trailing zeros removed)  | 436,049 bytes                                                       | 440,209 bytes                                                                                                       |
| Deployment slot in the program data |                                                                     | 478,415,761 (7 Dec 02:21 UTC, an `ExtendProgram`); last `Upgrade` at 476,314,795 (1 Dec 21:21 UTC)                  |
| OtterSec                            | verified at 17:14 UTC on 9 Nov, after the 9 Nov upgrade             | `is_verified: false`; the upgrade authority's entry still names `c641278`                                           |

- Program `swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB`, program data `Bb6gN8CtkMXf7cfXKnWysmdBg5B8EZfP5kus5TsyH5Es`, upgrade authority `8o2ZThbZ5Bky4RcPVBYjyWuzVtqfwfqPMbsboTkFf3aQ` (a Squads vault).
- Successful writes to the program data since 28 Sep 2026 (failed attempts excluded: 10 on 28 Sep, and one earlier, on 13 Aug): 14 upgrades through Squads (four on 28 Sep; 30 Sep; 2, 20, 21, 22 and 29 Oct; 4, 9 and 16 Nov; 1 Dec) and 5 `ExtendProgram` calls (three on 28 Sep, 5 Nov, 7 Dec). Release `upgrade-11` is the build OtterSec verified at 17:14 UTC on 9 Nov, minutes after the 9 Nov upgrade; the 16 Nov and 1 Dec builds have no release.
- The release binary and the live one behaved the same in every test here. That says nothing about code paths these tests do not reach.
- License: AGPL-3.0, copyright Anagram Ltd. The committed fixture is the release because its corresponding source is public; the live binary's source is unknown, so VoxSol could not meet the AGPL's source offer for it and does not commit it. Notice, license text and a question for a lawyer are in `test/fixtures/README.md`.

### Watching for upgrades

`pnpm --filter @voxsol/allowance test:live` (`scripts/live.ts`) reads the program and its program data from a public RPC (`SWIG_LIVE_RPC`, by default `https://api.mainnet-beta.solana.com`; keyless, no `Origin` header), prints the executable hash and deployment slot against those pinned in `swig-live.json`, runs the whole suite against the live binary, and exits non-zero if either changed or a test failed. `.github/workflows/swig-live.yml` runs it daily and on demand, apart from the main CI job. GitHub runs schedules only on the default branch, so the daily run starts once v2 is merged to `main`; until then, start it by hand. Transient failures (no response, a rate limit, a server error) are retried three times with pauses of 5, 15 and 30 seconds. Exit 1 means the program changed or a test failed against it; exit 2 means the program could not be read at all, so nothing is known; the job summary says which. When it reports a change: pause the AI, read what changed, rerun, and update `swig-live.json` in the same commit as any test changes.

**Nothing pauses the AI automatically yet.** The job only reports. The app-side switch (the plan's "one switch that pauses all AI actions") must, when this job reports a changed program, stop the server from proposing or preparing any allowance transaction, and make the browser refuse to sign any `SignV2` with the device key, until a person has reviewed the change and the job passes against the new pin. The browser can check this on its own, without trusting the server: read the Swig program data's deployment slot through its own RPC connection before each device signature and refuse if it differs from the pinned one. The passkey paths (Stop AI, Move AI funds home) must stay available while paused.

## The Swig configuration for each role

All keys are Ed25519 (authority type 1). Amounts are base units. Each action is an 8-byte header plus its data.

| Role     | Key         | Actions                                                                                                                                                                                                                               |
| -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0, root  | main wallet | `All`                                                                                                                                                                                                                                 |
| 1, trade | device key  | `Program(JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4)` (40 bytes); then for each beta token, with wrapped SOL (`So111…112`) standing for SOL: `TokenRecurringLimit(mint, window, per_window)` (72) and `TokenLimit(mint, total)` (48) |
| 2, pay   | device key  | `Program(TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA)` (40); then for each contact and token: `TokenRecurringDestinationLimit(mint, contact's token account, per_window, window)` (104)                                               |

Never give the device roles `All`, `AllButManageAuthority`, `ManageAuthority`, `ProgramAll`, `ProgramCurated`, `CloseSwigAuthority`, `ReplaceAuthority`, `ManageAuthorizationLocks` or any SOL limit. With no SOL limit, the trade role cannot move native SOL at all: a program it allows was refused when it tried (`hostile-program.test.ts`). SOL trades use a standing wrapped-SOL account that only the root wraps and unwraps. `tradeRoleActions` and `payRoleActions` in `src/presets.ts` build these lists.

## How limits and windows really behave

- **What counts:** only tokens leaving token accounts the wallet address owns, per mint, measured as balance drops around each instruction Swig runs. Arrivals are not counted and do not offset earlier spending. Selling SOL is charged to the wrapped-SOL limit; buying SOL with USDC is charged to USDC. Any outflow of a mint the role has no limit for is refused.
- **Where it goes is not checked** on the trade role, and Swig has no way to check it. No Swig action looks at what arrives anywhere. Destination limits match only a direct token transfer out of the wallet, so on the trade role they would refuse swaps altogether rather than pin a swap's output to the wallet's own accounts. The only stronger option is a program-exec authority with a guard program of VoxSol's own that checks the outputs, which is out of scope for December. So a stolen device key, or a hostile route, can move each capped token anywhere, up to its cap, and the caps are the bound.
- **Fixed windows** (trade role, `TokenRecurringLimit`): a spend at slot `s` refills the cap when `s - last_reset > window`, then sets `last_reset = floor(s / window) * window`. Windows are aligned to slot 0, not to the first spend, and the refill happens only when someone spends. Up to twice the cap can go out across a boundary.
- **Rolling windows** (pay role, `TokenRecurringDestinationLimit`): the same refill test, but `last_reset` becomes the spend's own slot.
- **The total** (`TokenLimit`) only goes down. When a role has both, both are charged, the total first.
- **One recurring limit per token per role.** A second `TokenRecurringLimit` for the same mint is refused when the role is added (error 1016).
- **Changing the trade role once it has spent rewrites all of it.** Swig runs all three partial updates (add actions, remove by type, remove by index) through its replace-all path, which re-checks every action already in the role as if it were new. A trade role's daily limit (`TokenRecurringLimit`) passes that check only if its counter equals its cap and its `last_reset` is 0, so once the trade role has spent, only a full rewrite works, and the rewrite hands back a full daily cap even if today's was spent. Refilling the total, tightening a cap and adding a token all go this way. The daily cap is therefore soft around refills and window boundaries; the total is the real bound; and every rewrite must set each total to what is **left**, never to the original, or a tightening would refill the budget.
- **The pay role is different.** Its contact limits (`TokenRecurringDestinationLimit`) accept any counter at or below the cap, so partial updates keep working after it has spent, and the counters already there are kept: adding a contact to a pay role that has spent left the first contact's counter where it was (`refill.test.ts`).
- **A rewrite is not race-free.** Approving with the passkey takes seconds. Anything the device spends between reading what is left and the rewrite landing goes back into the total, and the daily cap refills anyway, so each rewrite can overshoot by up to one daily cap per token. Two ways out:
  - _Check the counters on-chain in the same transaction._ Put an assertion before the update instruction that the config account's bytes for the role (or a hash of them) are still what was read, for example with a Lighthouse account-data assertion; if the device spent in between, the whole transaction fails and the user approves again. Cost: one more instruction (about 50 bytes with a hash), the Lighthouse dependency the plan already counts on, and a retry path in the app. Not built here: it needs Lighthouse's program as a second third-party fixture, a check of its license and its exact assertion layout, and encoders for them, which is more than a small change; it belongs with the Lighthouse work.
  - _Remove the role, read what is left, add it back._ Race-free, because after the removal lands the device can spend nothing; costs two passkey approvals and a gap with no AI in between, and the re-added role still starts a fresh daily window.
  - Removing and adding in **one** transaction is no better than replace-all: what is left is still read before signing, so the device can spend in between and that spending returns to the total.
- **Window length is in slots, not hours.** Mainnet slots averaged 213 ms on 7 Dec 2026 (`getRecentPerformanceSamples`, 30 samples, 208 to 218 ms), so 432,000 slots is 25.6 hours and a 24-hour window is 405,634 slots (`windowSlots(24, 213)`). If slot times change, every window drifts.
- **Errors:** window cap spent: Solana's built-in `InsufficientFunds` from Swig; total spent: 3011; contact cap spent: 3032; nothing allows it: 3006; authority or delegate changed: 43; wallet address taken over: 71; another role managed without permission: 3010; wrong or missing signer: 3005; role gone: 12; rent claimer missing: 61. All from Swig; map them to the app's own words.

## Keeping the whole allowance under ₹2,000

Swig caps each token in its own units and knows no prices, so "₹2,000 across all tokens" cannot be expressed on-chain. VoxSol sizes one total per token so their sum stays under the cap, with headroom for prices to rise before the next refill: `total = cap × share ÷ (1 + headroom) ÷ price`, rounded down (`sizeTotals` in `src/budget.ts`). A round trip (USDC to SOL and back) draws on both totals, so the sum of the totals at their prices bounds what can leave.

Worked example (`budget.test.ts`): cap ₹2,000, headroom 25%, prices SOL ₹12,000, USDC ₹84.50, USDT ₹84.40, shares 40%, 40%, 20%:

| Token | Total                              | Worth today | Worth after a 25% rise |
| ----- | ---------------------------------- | ----------- | ---------------------- |
| SOL   | 0.0533 SOL (53,333,333 base units) | ₹640        | ₹800                   |
| USDC  | 7.57 USDC (7,573,964)              | ₹640        | ₹800                   |
| USDT  | 3.79 USDT (3,791,469)              | ₹320        | ₹400                   |
| Sum   |                                    | ₹1,600      | ₹2,000                 |

**The real bound.** With shares of 40/40/20 and flat stablecoins, SOL's total is worth ₹640 of ₹1,600 today, so the cap breaks if SOL rises more than 62.5% before the next resize (`budget.test.ts`). On top of the totals: each rewrite mid-month gives back the daily caps (a full daily cap per token at once), and a rewrite that races the device can return up to one more daily cap per token to the total (above). Callers must round prices **up** (a price rounded down sizes a total larger than is safe). Resize at each refill, writing totals as what is left, not more. Stablecoins barely move, so a lower headroom for them is reasonable; SOL needs the full one.

**The pay role has no total unless one is added.** As configured above it holds only per-contact caps per window, so over a month it could move up to one cap per contact entry per window (30 windows a month at one a day), bounded in the end only by what the allowance holds. A pay role can also carry a `TokenLimit` per token, charged across all its contacts (`pay-role.test.ts`); add one, sized inside the ₹2,000 with the trade role's totals, so both roles together stay under the cap.

## Sizes

Serialized v0 transaction size against Solana's 1,232-byte limit; accounts against the 64-account limit. Every transaction includes `SetComputeUnitLimit` and `SetComputeUnitPrice` (52 bytes, one account), as real sends do. LiteSVM runs oversized transactions that no validator would accept, so the harness enforces the byte limit itself and Kit enforces the account limit.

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

**Rent** (refundable): config account 1,178,560 lamports at creation (104 bytes), 7,071,360 with a 3-token trade role and a 6-entry pay role; wallet address 650,240; each token account 1,488,440. With three token accounts and those roles: about 0.0122 SOL, plus the device's 0.01 SOL float. Removing both roles frees 5,892,800 lamports. These match mainnet's `getMinimumBalanceForRentExemption` on 7 Dec 2026.

**Compute** (stand-in figures, not a real route's): moving funds home used under 100,000 units. Around a 33-account route whose writable accounts hold real-sized data (tick arrays of about 10 KB, pool states, vaults, oracles), SignV2 added about 19,500 units (22,611 wrapped against 3,151 bare); the pool accounts' sizes barely matter, because beyond the wallet's own accounts Swig hashes only accounts its signers control. A real Jupiter route's own compute, often 100,000 to 400,000 units, comes on top.

## Can a Jupiter `/build` swap be wrapped?

Yes, with room to spare. Wrapping cost 115 bytes in the test: about 50 in the instruction (SignV2's 8-byte header and a second, compact list of the route's account indexes) and the rest for accounts the bare swap does not have (Swig's program id, the config, and the wallet address as an account separate from the signer), less Jupiter's id, which moves into a lookup table. The route's accounts move into SignV2's account list, so lookup tables keep working: pools, vaults, oracles and even Jupiter's program id (now only an account of SignV2, not the program invoked) can come from Jupiter's tables. What cannot: the device key, the wallet address and its token accounts, the Swig config and the Swig program. A 33-account route came to 615 bytes with three tables; the largest route that fits is 59 accounts, where the 64-account limit binds before the byte limit. Without lookup tables the same route is 1,474 bytes.

Conditions for this to hold with the real Jupiter: `/build` with `wrapAndUnwrapSol=false`, every output token account created at setup (so Jupiter returns no setup instructions that need the wallet's signature), compute budget and any Lighthouse assertion outside the wrapper, and only the swap instruction inside it.

## Swig's TypeScript SDK and Kit 8

`@swig-wallet/kit` 3.0.0 (3 Nov 2026, Apache-2.0, the latest) depends on `@solana/kit` `^2.1.0`, and so do `@swig-wallet/lib` and `@swig-wallet/coder`. Version 3.0.0's source is not in the public `swig-ts` repository, whose main branch is at 2.1.0.

- **Directly:** no. Installing it adds Kit 2.3.0 next to our 8.6.0. Its instruction objects have the same shape as Kit 8's at runtime (they ran through Kit 8 and LiteSVM unchanged), but its types are Kit 2's (`IInstruction`, `IAccountMeta`), so every handoff needs a cast.
- **Forcing Kit 8 with a pnpm override:** create, add, sign and remove ran at runtime against Kit 8.6.0. But its type declarations import names Kit 8 no longer has, so they silently become `any`. Untested beyond those four calls.
- **Bundle cost** on top of a Kit 8 app (esbuild 0.27.7, minified, browser): the SDK adds 198 KB (42 KB gzipped) with its own Kit 2 copy, or 171 KB (34 KB gzipped) with Kit 8 forced. These builders add 9 KB (3 KB gzipped).
- **Building by hand** took about 800 lines of code in `src/`: the action encoders and decoder, CreateV1, AddAuthorityV1, RemoveAuthorityV1, UpdateAuthorityV1 (replace-all form), ReplaceAuthorityV1, SetRentClaimerV1, SignV2 with its compact instruction format, a reader for the config account, the window model and the budget sizing. Swig's `program/idl.json` is not enough to do this from: it lists each instruction's accounts but no arguments, gives the discriminator as a u8 where the program reads a u16, and marks the config account as a signer on AddAuthorityV1, which it is not. The layouts here come from the Rust structs in `program/src/actions` and `state/src/action`. The LiteSVM tests are the proof that each layout is right, and `encoding.test.ts` matches the SDK byte for byte. The transaction checker in `@voxsol/solana` will need the same decoders to read SignV2 before the device signs.

## Surprises

1. The live program changes about weekly without a release, and was extended this morning, likely ahead of another upgrade.
2. No daily-plus-monthly: one recurring limit per token per role.
3. The device key can remove its own roles: Stop AI on the device can be immediate and on-chain, with no passkey; the passkey path stays for a lost device.
4. Without a rent claimer, freed rent goes to whoever pays the removal, here the device key.
5. The beta configuration (6 contact entries) needs three setup transactions; both roles fit together only with at most 3 entries for 3 tokens, 4 for 2, or 6 for 1.
6. Contact limits name the contact's token account, not their wallet: a contact needs a token account for each token before it can be added, and if they close it and open another, the limit no longer matches until the role is rewritten.
7. Contact windows are rolling while trade windows are fixed; the same "per day" behaves differently on the two roles.
8. LiteSVM accepts oversized transactions; size has to be checked by the test, as here.
9. The trade role does not and cannot bind where a swap's output goes.
10. Once the trade role has spent, any change to it is a full rewrite that refills the daily caps and can race the device.

## What this means for the plan

- **"MCP can tighten limits but never loosen them" cannot be enforced on-chain for the trade role.** Every change to a trade role that has spent is a full rewrite, which restarts the daily window, and VoxSol's server holds no key that could make the change anyway. So tightening through MCP has to be a server-side rule: the server refuses proposals above the tighter limit, and the on-chain caps stay the outer bound until the user rewrites them with the passkey.
- **Removing the roles is the only on-chain change that never loosens anything**, so Stop AI is unaffected: from the device (self-removal) or with the passkey.
- The pay role's contact limits can be changed in place, but the same server-side rule should apply to keep one model for both roles.

## What an outside reviewer should look at first

1. `program/src/actions/sign_v2.rs` at the deployed commit, once Swig names it: the outflow accounting (`record_token_debit`, `consume_general_token_limit`) and the per-CPI destination check (`require_destination_debit`), which are what the caps rest on.
2. Whether the trade role's missing destination check is acceptable at ₹2,000, given that a stolen device key or a hostile route can move the capped tokens anywhere.
3. `src/instructions/sign.ts` here: the compact encoding and how it marks the wallet address (Swig signs for it; any inner instruction naming it gets its signature, which is why the program allowlist matters).
4. The upgrade process: who holds the Squads keys, its threshold, and how VoxSol learns of an upgrade before users do.

## What PLAN section 3 asks for that this spike did not test

- Setup in one passkey approval (the setup is two or three transactions; whether Privy's 2-minute MFA window covers them is for the Privy spike).
- Where the device key lives: a non-exportable browser key kept with `navigator.storage.persist()`, and what happens when iOS clears it.
- Topping up the device's 0.01 SOL fee float with a prompt when it runs low.
- The on-chain counter check that makes a rewrite race-free (above).
- "₹500 left until 3:40 pm tomorrow": `src/windows.ts` gives the slot; turning a slot into clock time needs the measured slot time and was not built.
- Daily sessions (`Ed25519Session`, P1).
- Lighthouse assertions around the wrapped swap.
- The browser's check of a `SignV2` transaction before the device signs (the `@voxsol/solana` checker does not yet decode SignV2).
- A real Jupiter route through the trade role, on a mainnet fork (Surfpool).

## What this spike could not determine

- Which source the live program was built from, and what changed after `c641278`.
- Anything about Jupiter's real program: real routes, their table coverage, setup instructions, or compute. The stand-in proves what Swig checks on a program it allows, nothing about Jupiter.
- Behaviour on a real cluster: fees, priority, landing, and Swig's compute under real routes.
- Secp256r1 passkey authorities and sub-accounts were not exercised; authorization locks only as a refusal.

## Questions for Swig's team

1. Which commit built the live program (`b84131464fad…`, deployed on 1 Dec), and what upgrade follows the 7 Dec `ExtendProgram`?
2. How do integrators hear of an upgrade before it executes, and what is the signing threshold of the Squads multisig behind the upgrade authority?
3. Is "one recurring limit per token per role" permanent, or will a role be able to hold a daily and a monthly limit for one token?
4. Is there a plan to let a role bind a program's outputs to the wallet's own accounts, so a trade role could not send a swap's output elsewhere?
5. Is a role removing itself without `ManageAuthority` intended, and will it stay?
6. Will the instruction layouts stay stable for clients built by hand from the Rust structs, and will the IDL describe the arguments?
7. Will the repository get a LICENSE file?

## Running

```sh
pnpm --filter @voxsol/allowance test                       # against the committed release
pnpm --filter @voxsol/allowance test:live                  # against the live program (network)
VOXSOL_SWIG_SO=/path/to/swig.so pnpm --filter @voxsol/allowance test   # against any other build
```

`test` touches no network and no real key; every key is generated per test.
