# Activity

PLAN.md section 3, "Portfolio", the Activity row: sends, swaps and receives from VoxSol's ledger plus chain history; moves between the user's two wallets are not counted as sales; dust from unknown senders is hidden (address poisoning). The signed-in user sees what left, what arrived and what failed, with exact token amounts, the value stored at the time, and a link to a public explorer for each.

## Where things are

| Path                                             | What it is                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `contract.ts`                                    | The route's query (a cursor, nothing else), its entries and its answer, shared by the browser and the server |
| `server/activity-route.ts`, `app/api/activity/`  | `GET /api/activity` on the route kit (`src/server/README.md`)                                                |
| `server/load-activity.ts`                        | One page: the ledger and the chain read side by side, then merged                                            |
| `server/merge.ts`, `server/cursor.ts`            | The merge, newest first, and the cursor that says where each source stands                                   |
| `server/chain-reads.ts`, `server/receives.ts`    | The chain's lists and transactions, bounded and cached, and what each transaction is to the wallet           |
| `../chain/server/server-history.ts`              | `getSignaturesForAddress` and `getTransaction` on the server's own RPC (Helius, the key in a header)         |
| `dust.ts`, `counterparty.ts`, `activity-view.ts` | In the browser: the thresholds, names from the verified book or masked addresses, and what is hidden         |
| `between-wallets.ts`                             | Moves between the main wallet and the allowance: detected once the allowance exists                          |
| `activity-section.tsx` and the `.tsx` beside it  | The section in the signed-in view                                                                            |

## What is listed

One list, newest first, 20 entries a page (a page finishes a block it has begun, so it can hold a few more), with a cursor for the next.

- **From the ledger** (`@voxsol/db`, read afresh on every page, never cached): sends and swaps, each with its status (submitted, final, failed), how a failure went (`landed`: it landed and failed, and its network fee was paid; `never_landed`: nothing left the wallet), every leg, the fee, and the value stored when it was recorded, shown as "then". A send names its recipient, the address of the contact its proposal paid (`sendRecipients`). Receives the ledger holds are listed too.
- **From the chain** (the server's RPC, at `finalized`): SOL, USDC and USDT that arrived in the wallet or its USDC and USDT token accounts in a transaction the wallet did not sign. Amounts come from the balances before and after, not from instruction data. A transaction the ledger already has is never read or listed again (`ledgerSignaturesAmong`); one the wallet signed is its own (a send or swap made elsewhere) and is not a receive; a failed one moved nothing. A receive carries no value: no price for that moment is known, and none is invented.
- **Not listed:** transfers of tokens outside the beta's (counted, "not listed: N"), transactions the server could not read (counted, with the explorer for them), and anything else the wallet did without signing.
- **Between your wallets:** an entry whose other side is one of the user's other wallets gets the kind `between_wallets`, worded "Between your wallets (not a sale)". `otherOwnWallets()` returns nothing until the allowance exists, so nothing is detected yet; the allowance lane makes it return the user's Swig wallet from the user's record.

The section says the entries come from VoxSol's server and that Solana Explorer is the place to check each one. Status sentences are the send flow's own (a test holds them equal in both languages). Times are in the browser's own zone. Amounts are exact, to the token's last decimal.

## Address poisoning

Attackers send dust, or transfers of nothing, from an address made to start and end like one the user pays, hoping the user copies it from their history. So:

- **Small incoming transfers are hidden** behind "Small incoming transfers hidden: N", shown on a tap, unless the sender is exactly a contact of the address book this browser verified. The thresholds are compiled in (`dust.ts`), in base units, so no server can move them:

  | Token | Hidden below      | About |
  | ----- | ----------------- | ----- |
  | SOL   | 0.001 (1,000,000) | ₹12   |
  | USDC  | 0.10 (100,000)    | ₹9    |
  | USDT  | 0.10 (100,000)    | ₹9    |

  Each is near ₹10 on 8 Dec 2026 (1 SOL about ₹12,000, 1 USD about ₹92.50): below what a person sends on purpose, and far above what poisoning costs (often a few thousand lamports, or 0.000001 USDC). A transfer of nothing is always below. Without a verified book (loading, failed, or unusable) no sender is known, so every small receive is hidden.

- **Names come only from the verified book**, resolved in the browser against the session's wallet (`features/contacts/verify-book.ts`), never from the server. Any other address is shown masked (first and last four characters) and marked as not a contact. One that masks the same as a contact's ("looks like Mom's address, but it isn't") says so.
- **Nothing here can be copied, saved or paid.** Activity offers no button to send to, save or copy an address, and shows none in full. Where the hidden transfers are shown, it says new addresses are pasted or scanned, never taken from history.
- The sender of a receive is the address whose balance of that token fell most. A system account's or a token account's balance can't fall without its owner, so a contact's name never appears unless the contact really paid. A transfer of nothing names no sender.

## Reading history on Helius's free plan (checked 8 Dec 2026)

| Method                                                                                                      | Credits    | Notes                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`getSignaturesForAddress`](https://www.helius.dev/docs/api-reference/rpc/http/getsignaturesforaddress)     | 1          | At most 1,000 a call, newest first, paged with `before`; `finalized` or `confirmed`. It does **not** include transactions that name only a token account |
| [`getTransaction`](https://www.helius.dev/docs/api-reference/rpc/http/gettransaction)                       | 1          | `finalized`, encoding `json`, `maxSupportedTransactionVersion: 0`                                                                                        |
| [`getTransactionsForAddress`](https://www.helius.dev/blog/introducing-gettransactionsforaddress) (not used) | 10 per 100 | Covers token accounts in one call, but "on all paid plans" only                                                                                          |

Credits: [helius.dev/docs/billing/credits](https://www.helius.dev/docs/billing/credits) (free plan: 1M a month). Rate limits: [helius.dev/docs/billing/rate-limits](https://www.helius.dev/docs/billing/rate-limits) (free plan: 10 RPC requests a second, for the whole app).

So each page makes, at most: one `getSignaturesForAddress` per list (the wallet and its USDC and USDT associated token accounts, 25 signatures each), then up to 10 `getTransaction` calls, 2 at a time, newest first. That is 13 credits for a first page. Lists are kept 15 seconds per server instance and each transaction's verdict 10 minutes (finalized data doesn't change), so a reload costs little. The chain gets 5 seconds a page: past that, or on any failure of the lists, the page shows the ledger alone with a notice, and the rest of that listing does too ("Refresh" tries again). A transaction read that fails stops the page there; "More" picks it up. Each page also costs one read from the kit's budget (20, then 60 a minute, shared by all reads), and a page budget of its own, 10 then 20 a minute, because the caches don't help a user who pages on and on.

**What the list can't show on this plan:**

- Token accounts other than the wallet's associated ones are not read, nor its wrapped SOL account: wrapped SOL sent there appears only if the transaction also names the wallet.
- A block holding more of the wallet's transactions than one read returns (25) ends the chain's part of the listing ("Older money you received can't be listed here"): the merge takes a block whole, so it can't page inside one.
- A version 1 transaction (which Helius now documents) can't be read at version 0: it is counted as unreadable, with the explorer for it.
- Receives show no value: there is no price for the moment of a receive on this plan.
- Receives appear once finalized, about 13 seconds after they land.

## Paging

The cursor (`server/cursor.ts`) holds a position in each source: the ledger's last entry (time and ID) and, for each chain list, the last signature taken; never an address. The wallet is always the one first use bound to the account, so a changed cursor can only move within the user's own history, and the query takes no other parameter (`?address=` is refused). The merge consumes each source in its own order, so nothing is skipped or listed twice; it takes the chain one block (slot) at a time across all three lists, because one transaction can appear in several, and only once every list shows an older entry after it.

## After a send or a swap

Nothing to wire: the ledger part is read from the database on every page, and the section asks for the first page each time it opens, so a send or swap made in the Send section shows the next time Activity opens (and on "Refresh"), with the status its ledger entry has then.

## Left for later

- Shared budgets: the page budget and the caches are per server instance, like the kit's.
- The allowance: `otherOwnWallets()` returns the user's Swig wallet, and the allowance's own history is read as a fourth list.
- Values for receives, from a historical price source.
- Reading the wallet's other token accounts (`getTokenAccountsByOwner`), and version 1 transactions once their encoding is checked.
- Receives into the ledger itself, so they need not be read from the chain again.
- A tax export (P1) built on this list.
