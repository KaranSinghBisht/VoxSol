# Activity

The list of what happened: sends, swaps and receives from VoxSol's ledger plus chain history; moves between the user's two wallets are not counted as sales; dust from unknown senders is hidden (address poisoning). The signed-in user sees what they sent and swapped through VoxSol, what moved to and from their AI allowance and what the AI spent from it, what arrived, what left the wallet some other way, and what failed, with exact token amounts and the value stored at the time. The explorer is linked for the user's own transactions and for receives from a contact, never for a receive from anyone else (below).

## Where things are

| Path                                                | What it is                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `contract.ts`                                       | The route's query (a cursor, nothing else), its entries and its answer, shared by the browser and the server  |
| `server/activity-route.ts`, `app/api/activity/`     | `GET /api/activity` on the route kit (`src/server/README.md`)                                                 |
| `server/load-activity.ts`                           | One page: the chain read, then the ledger, then the two merged                                                |
| `server/merge.ts`, `server/cursor.ts`               | The merge, newest first, and the cursor that says where each source stands                                    |
| `server/chain-reads.ts`, `server/receives.ts`       | The chain's lists and transactions, bounded and cached, and what each transaction is to the wallet            |
| `server/rpc-limiter.ts`, `server/issued-cursors.ts` | The instance's limit on provider calls, and the cursors it handed out                                         |
| `../chain/server/server-history.ts`                 | `getSignaturesForAddress` and `getTransaction` on the server's own RPC (Helius, the key in a header)          |
| `dust.ts`, `counterparty.ts`, `activity-view.ts`    | In the browser: the thresholds, names from the verified book or masked addresses, and what is hidden          |
| `server/own-accounts.ts`, `server/own-moves.ts`     | Every account that is the user's, their AI allowances' included, and what a transaction is across all of them |
| `activity-section.tsx` and the `.tsx` beside it     | The section in the signed-in view                                                                             |

## What is listed

One list, newest first, 20 entries a page (a page finishes a block it has begun, so it can hold a few more), with a cursor for the next.

- **From the ledger** (`@voxsol/db`, read afresh on every page, never cached): sends and swaps, each with its status (submitted, final, failed), how a failure went (`landed`: it landed and failed, and its network fee was paid; `never_landed`: nothing left the wallet), every leg, the fee, and the value stored when it was recorded, shown as "then". A send names its recipient, the address of the contact its proposal paid (`sendRecipients`). Receives the ledger holds are listed too.
- **From the chain** (the server's RPC, at `finalized`), every transaction naming the wallet, its USDC and USDT token accounts, or the account of one of the user's three newest AI allowances, that the ledger doesn't have (`ledgerSignaturesAmong`, asked 1,000 at a time: the ledger's are never read or listed again). Amounts come from the balances before and after, not from instruction data.
  - **Receives:** SOL, USDC and USDT arrived and nothing of the wallet's left, in a transaction the wallet did not sign. A receive carries no value: no price for that moment is known, and none is invented.
  - **"Left your wallet outside VoxSol":** anything the wallet signed that VoxSol's ledger doesn't have (a send or swap made with an exported key, or in another app), and any fall in its balance it didn't sign: a delegate can move a token account's balance without its owner, which is how a drain looks. Listed with every leg both ways, the fee when the wallet paid it, the address that received most, and the explorer link (it is the user's own outgoing transaction). Never hidden.
  - **A swap not recorded yet:** a swap reaches the ledger only once its amounts are read back from the chain, so for a moment the chain has it and the ledger doesn't. A transaction carrying the wallet's signature of one of the user's submitted swaps is therefore listed as "Swapped", with what moved and no stored value, never as money that left outside VoxSol. The submitted swaps are read first, then which signatures the ledger has, then the ledger's page, and a signature on that page is dropped from the chain's part: whenever the record is written, the swap shows exactly once (`server/test/load-activity.test.ts` writes it at every point).
  - A failed transaction moved nothing but a fee and is not listed.
- **Between the user and their AI allowance** (`between_wallets`): "To your AI allowance (not a sale)", "Back from your AI allowance (not a sale)", and "Between you and your AI allowance (not a sale)" when nothing but the fee changed. Setting an allowance up, stopping it and bringing its money home are this. The balances decide it, never a name in the transaction (`server/own-moves.ts`): everything that moved has to have stayed with the user. One exception is allowed: a transaction that also pays for the allowance's own account may leave up to 0.01 SOL with someone else, because opening an allowance leaves that much with the AI's own key for its fees, and the server can't tell that key from a stranger. Never a token, and never in any other transaction. When more than that went elsewhere, the entry is "Left your wallet outside VoxSol" and names who got it.
- **What the AI spent** from the allowance: "Sent by your AI" and "Swapped by your AI", with who was paid. These are read from the allowance's own history, since the main wallet neither signs them nor is named in them. No fee is shown: it came out of the AI's own fee money.
- **What the AI had left for fees**, which a Stop sends home in a transaction of its own. On the chain that transaction names the AI's key and no allowance, so the server lists a receive from an unknown address. The phone that sent it kept its signature (`features/allowance/fees-home.ts`, local storage, the newest twenty), and there it is "Back from your AI allowance (not a sale)", with its link, however small. Only that exact signature counts, never the key's address.
- **Which allowances are the user's** is worked out from the wallet's address and checked on the chain: only an account whose root is this wallet counts, so an account a stranger opened at the user's address is left out. When the chain can't say, nothing is read from it and the page shows the ledger alone with the usual notice, because a move into an allowance would otherwise be listed as money that left.
- **Not listed:** transfers of tokens outside the beta's (counted, "not listed: N"), a transaction that names the user's accounts and moves none of their money, and transactions the server could not read (counted). A transaction the provider says it lacks leaves the page stopped there, so the next page asks again; after 3 tries on one server instance it is counted unreadable, so one missing transaction can't stop the listing. A block with no time shows "Time unknown".

The section says the entries come from VoxSol's server and that Solana Explorer is the place to check them. Status sentences are the send flow's own (a test holds them equal in both languages). A send or swap that failed is titled "Not sent" or "Not swapped", so the title alone never says money moved when it didn't. Times are in the browser's own zone. Amounts are exact, to the token's last decimal.

## Address poisoning

Attackers send dust, or transfers of nothing, from an address made to start and end like one the user pays, hoping the user copies it from their history. So:

- **Small incoming transfers are hidden** behind "Small incoming transfers hidden: N", shown on a tap, unless the sender is exactly a contact of the address book this browser verified. The thresholds are compiled in (`dust.ts`), in base units, so no server can move them:

  | Token | Hidden below      | About |
  | ----- | ----------------- | ----- |
  | SOL   | 0.001 (1,000,000) | ₹12   |
  | USDC  | 0.10 (100,000)    | ₹9    |
  | USDT  | 0.10 (100,000)    | ₹9    |

  Each is near ₹10 on 8 Dec 2026 (1 SOL about ₹12,000, 1 USD about ₹92.50): below what a person sends on purpose, and far above what poisoning costs (often a few thousand lamports, or 0.000001 USDC). A transfer of nothing is always below. Without a verified book (loading, failed, or unusable) no sender is known, so every small receive is hidden.

- **Names come only from the verified book**, resolved in the browser against the session's wallet (`features/contacts/verify-book.ts`), never from the server. Any other address is shown masked (first and last four characters) and marked as not a contact. One that shares its first three or its last three characters with a contact's, case aside, says so ("looks like Mom's address, but it isn't"): matching three characters, in any case, is thousands of times cheaper to grind than four exactly.
- **Nothing here can be copied, saved or paid.** Activity offers no button to send to, save or copy an address, and shows none in full. Where the hidden transfers are shown, it says new addresses are pasted or scanned, never taken from history.
- **No explorer link for a receive from outside the book**, shown or hidden: the explorer shows every address in full with a copy button, so its page would hand over the very address poisoning wants copied. Such a row says why it has no link, and shows no signature, nor any part of one, that leads there. Sends, swaps, moves to and from the AI allowance, what the AI spent, what left outside VoxSol, and receives from a contact are linked.
- The sender of a receive is the address whose balance of that token fell most. A system account's lamports can't fall without its signature, and a token account's balance falls only by its owner or a delegate the owner approved, so a contact is named only when the contact, or someone they let spend for them, paid. A transfer of nothing names no sender.

## Reading history on Helius's free plan (checked 8 Dec 2026)

| Method                                                                                                      | Credits    | Notes                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`getSignaturesForAddress`](https://www.helius.dev/docs/api-reference/rpc/http/getsignaturesforaddress)     | 1          | At most 1,000 a call, newest first, paged with `before`; `finalized` or `confirmed`. It does **not** include transactions that name only a token account |
| [`getTransaction`](https://www.helius.dev/docs/api-reference/rpc/http/gettransaction)                       | 1          | `finalized`, encoding `json`, `maxSupportedTransactionVersion: 1` (below)                                                                                |
| [`getTransactionsForAddress`](https://www.helius.dev/blog/introducing-gettransactionsforaddress) (not used) | 10 per 100 | Covers token accounts in one call, but "on all paid plans" only                                                                                          |

Credits: [helius.dev/docs/billing/credits](https://www.helius.dev/docs/billing/credits) (free plan: 1M a month). Rate limits: [helius.dev/docs/billing/rate-limits](https://www.helius.dev/docs/billing/rate-limits) (free plan: 10 RPC requests a second, for the whole app).

So each page makes, at most: one `getMultipleAccounts` to find the AI allowances (the first page only: the cursor carries their numbers after that), one `getSignaturesForAddress` per list (the wallet, its USDC and USDT associated token accounts, and the accounts of up to three allowances, 25 signatures each), read again with the 1,000 limit when one block fills the first read, then up to 10 `getTransaction` calls, 2 at a time, newest first. That is 14 credits for a usual first page, 17 for a user with three allowances, and 23 at most. Lists and the allowances are kept 15 seconds per server instance and each transaction's verdict 10 minutes (finalized data doesn't change), so a reload costs little. The chain gets 5 seconds a page: past that, or on any failure of the lists, the page shows the ledger alone with a notice, and the rest of that listing does too ("Refresh" tries again). A transaction read that fails stops the page there; "More" picks it up. **Limits, all per server instance for now:**

- Every provider call Activity makes waits its turn at one limiter (`server/rpc-limiter.ts`): one call every 200 ms, 5 a second, against the free plan's 10 a second for the whole app, so sends, which never pass through it, keep the rest. A call that would wait past 5 seconds is refused at once, so a burst of pages can't build a backlog.
- The pacing makes a first page slow: about 2.8 seconds on mainnet (29 Dec 2026). So the browser asks beside it for a first look, `?only=ledger`: the newest of VoxSol's own entries, after one call to find the allowances, in about 0.2 seconds. They show under "Looking for money you received…" until the page replaces them. A first look with nothing in it shows nothing, since money may have arrived. It takes no page from the page budgets.
- Each page costs one read from the kit's budget (40, then 60 a minute, shared by all reads), and pages have a budget of their own: 3 back to back, then 20 a minute, and 200 a day per user.
- A cursor is taken only if this instance handed it to this user in the last 30 minutes (`server/issued-cursors.ts`); anything else is `410 cursor_expired` and the list starts again from the top. So a made-up cursor, even one built from real signatures, can't skip the caches. What this can't do: tell a cursor another instance handed out from a made-up one (both are refused; the user taps Refresh), or survive a cold start.

**What the list can't show on this plan:**

- Token accounts other than the wallet's associated ones are not read, nor its wrapped SOL account: wrapped SOL sent there appears only if the transaction also names the wallet.
- A block holding more of the wallet's transactions than the largest read returns (1,000) ends the chain's part of the listing ("Older money you received can't be listed here"): the merge takes a block whole, so it can't page inside one. A block of more than 10 unread transactions takes a few pages to get through, 10 reads a page.
- A transaction of a version above 1, or an answer whose shape doesn't match its version (below), is counted unreadable.
- Receives show no value: there is no price for the moment of a receive on this plan.
- Receives appear once finalized, about 13 seconds after they land.

## Transaction versions (checked 8 Dec 2026)

Every transaction is read at `maxSupportedTransactionVersion: 1`, so versions legacy, 0 and 1 come back; a node refuses anything newer with -32015, and that read is counted unreadable. Version 1 matters: it is live on mainnet since slot 447,120,000, epoch 1035 (its feature account `txv1aq4pp281K9um3tnPgkfX8UqtFT6wcVW3hNezGLL`, read on the public RPC), and of 3,787 transactions in 10 finalized blocks read that day (slots 479,039,000 to 479,041,100), 2,057 were v1, 1,092 v0 and 638 legacy. A read at a limit of 0 fails for every v1 transaction.

The reader (`../chain/server/server-history.ts`) checks the answer's shape against its `version`, and anything else (no version, another one, or a shape that doesn't match) is unreadable:

| Version  | Message                                                  | Accounts, in the order balances follow                               | Signers                                                |
| -------- | -------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------ |
| `legacy` | `accountKeys`, `header`                                  | the keys                                                             | the first `numRequiredSignatures` keys; the first pays |
| `0`      | `accountKeys`, `header`, `addressTableLookups`           | the keys, then `meta.loadedAddresses` writable, then read-only       | the same; a loaded address never signs                 |
| `1`      | `accountKeys`, `header`, `transactionConfig`; no lookups | the keys: v1 has no lookup tables, so loaded addresses must be empty | the same                                               |

What Activity reads means the same in all three: `meta.err`, the balances before and after, the token balances with their owner and mint, and `meta.fee`, the whole fee charged to the first key (in v1, 5,000 lamports a signature plus the `priorityFee` its `transactionConfig` names, in lamports in all, where v0 set it with compute budget instructions). A v1 answer that carries lookup tables or loaded addresses is refused rather than read, so nothing can be shifted onto another account through them. So is a list of token balances naming one account twice, which would count its balance twice (no node sends one: none of the 7,574 lists observed did). Every observed transaction of each version read as found, and every v1 one had its keys as its accounts.

On Helius, the provider the server reads from, a real v1 transaction was read the same day (8 Dec 2026): the answer carries `version: 1`, a message with `accountKeys`, `header`, `instructions`, `recentBlockhash` and `transactionConfig`, and a `meta` with `loadedAddresses`, so every field the reader requires is there. Helius's documentation example shows no `header`; the real answer has one.

Sources: [SIMD-0385, Transaction V1 Format](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md) (status Activated: no lookup tables, the legacy header and key order, signatures matching the first keys); Agave's JSON for v1 (`UiRawMessage` in [transaction-status-client-types](https://github.com/anza-xyz/agave/blob/master/transaction-status-client-types/src/lib.rs): no `addressTableLookups`, always a `transactionConfig`) and its version check (`validate_version` in [transaction-status](https://github.com/anza-xyz/agave/blob/master/transaction-status/src/lib.rs)); [Helius on transaction v1](https://www.helius.dev/docs/rpc/transaction-v1) (`maxSupportedTransactionVersion: 1` on `getTransaction`, -32015 without it); [Chainstack on transaction v1](https://docs.chainstack.com/docs/solana-transaction-v1) (activation on 15 Sep 2026, the fee formula). [SIMD-0741](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0741-remove-transaction-v0.md), in review since 29 Nov 2026, would stop new v0 transactions; past ones stay readable here. The test answers (`../chain/server/test/history-answers.ts`) have the observed structure with made-up addresses.

## Paging

The cursor (`server/cursor.ts`) holds a position in each source: the ledger's last entry (time and ID) and, for each chain list, the last signature taken; and the numbers of the user's AI allowances, from which their addresses are worked out again. Never an address. The wallet is always the one first use bound to the account, so a changed cursor can only move within the user's own history, and the query takes no other parameter (`?address=` is refused). The merge consumes each source in its own order, so nothing is skipped or listed twice; it takes the chain one block (slot) at a time across all of its lists, because one transaction can appear in several, and only once every list shows an older entry after it.

## After a send or a swap

Nothing to wire: the ledger part is read from the database on every page, and the section asks for the first page each time it opens, so a send or swap made in the Send section shows the next time Activity opens (and on "Refresh"), with the status its ledger entry has then.

## Left for later

- **A budget shared across instances**, in the store the portfolio's shared budget will use (Upstash, `features/portfolio/server/shared-budget.ts`): the provider-call limiter (one app-wide rate for Activity), the page budgets including the daily cap, and the issued cursors, so a cursor from another instance is accepted and a forged one is still refused. Until then each instance keeps its own, so N instances allow N times the calls.
- Naming the AI's leftover fee money on a phone other than the one that sent it home, where it shows as a plain "Received" (above).
- An allowance past the user's three newest keeps its moves with the main wallet, but what its AI spent isn't listed; and the server looks at the first 20 allowance numbers only.
- Values for receives, from a historical price source.
- Reading the wallet's other token accounts (`getTokenAccountsByOwner`).
- A version 2, should one come: until its format is checked and read here, the node refuses it at the limit of 1 and it is counted unreadable.
- Receives into the ledger itself, so they need not be read from the chain again.
- A tax export (P1) built on this list.
