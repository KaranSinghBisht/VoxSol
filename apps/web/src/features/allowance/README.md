# The AI allowance in the browser

Four parts are built: finding and reading a user's allowance accounts, the device key that will sign for them, the gate that decides whether an exit may be signed, and the screens that call that gate. `use-signer.ts` only type-imports `AllowancePermit`. `ALLOWANCE_ENABLED` is true since 14 Dec 2026 (it was false while the slices were built), and the way out is on the page either way.

## Finding and reading the allowance

This is the part of the AI allowance that finds and reads a user's Swig
accounts from the main wallet alone, before anything is signed. There is no
screen here and no signature: these modules are called by later slices before
every signature, so a wrong answer here is a wrong signature there.

### How an allowance is found from the wallet

An allowance is a Swig wallet rooted in the user's main wallet. It is found
by deriving an id for each index `n` from 0 through 255:

1. `allowanceId(main, n)` is `SHA-256(ID_DOMAIN, the wallet address, one byte
n)`, no separator. `ID_DOMAIN` is the bytes of `voxsol:allowance:v1`.
2. The Swig config account for that id is a program derived address of the
   Swig program (`findSwigAccounts`). Discovery reads twenty ids at a time
   over the browser's own RPC connection and stops after twenty in a row are
   absent. Setup always takes the lowest absent id, so a gap only appears
   where the user closed an account through some other app. Swig has
   `CloseSwigV1`. VoxSol never sends it, and nobody closes twenty in a row,
   so stopping there hides no account this app would open or still use.
   PublicNode allows ten accounts in one `getMultipleAccounts`, and the chain
   splits a longer read, so twenty ids are two calls. `nextAbsent` is the
   lowest absent id in what was read, or null when every id through 255 is
   present.

The main wallet alone is enough: the id depends only on the wallet and `n`.
A read that fails, comes back malformed, or pairs an account with a different
id than the one derived for that index is `unavailable`. That is not the same
as finding no allowance. The config account stores its own 32-byte id at
offset 2 of the header. `readAllowance` does not return it, so discovery
reads those bytes after a successful decode and compares them to
`allowanceId(main, n)`.

### The four kinds

Every config address is classified as one of four kinds:

- **absent**: no account exists at that address.
- **ours**: a readable Swig account whose role 0 (the root) is the session
  wallet, and whose stored id is the id derived for that index. `ours` means
  the root is this wallet and nothing more. It is not permission to sign.
  Swig's create instruction does not need the root's signature, so anyone
  can create an account rooted here, including one with roles this app never
  added and a rent claimer that is not the main wallet. Setup never reuses
  an existing account. Every signature is decided later, by the gate's own
  checks. `rentClaimer` on the entry is who receives rent an exit frees, so
  a later screen can say where that rent goes.
- **unreadable**: an account owned by the Swig program at a derived address
  that this version's `readAllowance` cannot read. Bytes this version can
  read, but whose stored id is not the derived id, are not unreadable: the
  whole scan is `unavailable`.
- **foreign**: any other owner, or a Swig account whose root is not the
  session wallet. Foreign accounts are never signed for. A matching id with
  a different root is foreign. A different id is `unavailable`, even when
  the root is also wrong.

`readAllowance` checks neither the owner nor the address. Discovery checks
the owner before calling it, and checks the stored id after a successful
read, against the address and id this module derived.

### What a balance counts

`readBalances` reads the allowance wallet and the derived accounts for
wrapped SOL, USDC and USDT. It answers `{ ok: true, ... }` or
`{ ok: false, problem: 'unavailable' }`. It does not throw. A token account
counts only when the classic token program owns it, `parseTokenAccount`
reads it, and the mint and owner are the ones asked for. Wrapped SOL also
has to be a native account. A holding that can't come home is `stuck` and not
spendable: the issuer froze it here, or the main wallet's own account for that
token is frozen or no longer its own. A plan leaves it out and brings the rest
home.
The wallet counts only when it is a plain system account with no data. Any
other account at these addresses is unexpected, not a balance. A missing
account is absent, not unexpected.

### What the pin checks, and what it cannot

The pin decides whether the Swig program on chain is the build the tests ran
against. It reads two accounts over the browser's own connection, and a
passing pin returns the older of the two context slots and the source both
reads came from:

- the program account: owned by the upgradeable loader, executable, tag 2,
  and pointing at `SWIG_PROGRAM_DATA`;
- the first 12 bytes of the program data account: owned by the loader, not
  executable, tag 3, and deployed at `SWIG_DEPLOY_SLOT`.

Reads from two different sources are `unavailable`. A failed read is
`unavailable`, never "ok". What the pin cannot check: the executable hash.
That is a release check the daily job and the coordinator run, not something
this browser reads. The slot, tag, owner and pointer are the pin. A node
that is behind, or lying, can still answer with the old headers, and only
the on-chain caps bind at execution.

## The device key

The AI may spend only inside an on-chain allowance. The key that signs for it lives on the user's device, not on any server. This slice builds that key. Later slices use it; nothing in the app imports these files yet (`ALLOWANCE_ENABLED` is `false`).

### What it is

One Ed25519 key pair per user, per browser profile, generated in the browser as a non-extractable key and kept in IndexedDB. `loadDeviceSigner` and `createDeviceSigner` return a small signer wrapper that exposes only an address and `signTransactions`, never the key pair. The wrapper is frozen, and it has no way to reach the CryptoKey. The store's `get` still returns the key pair to other code on this origin. Before every signature the wrapper reads the store again and re-runs the same checks a load runs, signing only while a valid record is still there and its derived address is the wrapper's own. A signer handed out before Stop AI, or before a delete-and-recreate, therefore stops signing: the key in the store is the only key.

### Where it lives

- `device/key.ts`: create, load and delete, the capability probe, and the signer wrapper. Every rule lives here and is tested against the in-memory fake.
- `device/store.ts`: the thin IndexedDB wrapper. It opens `voxsol-allowance` (version 2, object stores `device-keys`, `presets` and `journal`). `device-keys` and `presets` are keyed by user id. `journal` is keyed by signature, with an index on user id, so one user's exit cannot replace another transaction that has not landed. It does get, put-if-absent and delete, and writes with `durability: 'strict'`. A closed connection is reopened, and every caller shares that one opening. A failure drops the stored connection only when it is still the one that failed, then the operation tries once more.
- `device/persistence.ts`: `navigator.storage.persist()` and `persisted()`.
- `device/status.ts`: the problem codes and the result types.
- `enabled.ts`: `ALLOWANCE_ENABLED`, on since 14 Dec 2026.

### The capability probe

`canHoldDeviceKey()` runs one full round trip: generate a non-extractable pair, store it, read it back, sign a fixed message with the private key that came back, verify with the public key that came back, then delete the record. Each probe uses its own record id, a reserved prefix plus `crypto.randomUUID()`, so two tabs probing together cannot delete each other's record. Any failure, including opening the store, answers `false`, never an exception, and the answer is cached for the page load. There is no fallback: no JavaScript Ed25519, no exportable key, no key made from bytes.

### Signing

`signTransactions` decodes each transaction's message bytes with Kit's compiled transaction message decoder. It signs only when this key's address is one of that message's required signers. Bytes that do not decode, and a message that decodes but does not name this key, are refused with `DeviceKeyCannotSignError`. Nothing in the batch is signed. Each signature dictionary is frozen.

If the stored key cannot be used, signing throws `DeviceKeyUnavailableError` instead. Its `problem` is the same code a load would return (`absent`, `storage_unavailable`, `mismatched_pair`, and the rest), so a later screen can tell a missing key from a store that only failed for a moment. The message on the error is fixed and carries none of the store's own text.

### Problem codes

- `unsupported`: this browser cannot generate or use a non-extractable Ed25519 key.
- `storage_unavailable`: the store refused a put, get or delete round trip. Nothing was kept or removed.
- `extractable`: a stored private key can be read out. The signer is refused, never used.
- `mismatched_pair`: the stored public key is not the private key's own, so the address would be one this device cannot sign for.
- `absent`: there is no key for this user on this device. A signer whose stored key was replaced by a different address also reports `absent`: the key that signer was for is gone.
- `invalid_user_id`: an empty id, or one starting with the probe's reserved prefix. The store is never touched.
- `invalid_record`: the record is not a real Ed25519 key pair. Both halves must be `CryptoKey`s with the right type, algorithm and usage, and a private half whose export rejects with exactly the non-extractable error.

### Persistence

`navigator.storage.persist()` is asked once when a key is created, and `navigator.storage.persisted()` is read on every load. `false`, a rejection or a missing answer from either is reported as `may_be_cleared`, never as a refusal. Only a failed store round trip refuses.

### Deleting

`deleteDeviceKey` deletes the record first and reports `{ ok: true }`, or `{ ok: false, problem: 'invalid_user_id' | 'storage_unavailable' }`, and never rejects. Telling other tabs is best effort: it posts `{ userId, deleted: true }` on a `BroadcastChannel` named `voxsol-allowance`, a missing or failing channel is ignored, and a channel this call opened is closed after posting. Nothing keeps a signer in a module variable or any cache that outlives one call.

A signature already returned, and a signature still in flight when the delete commits, are not undone. Deleting the key stops this device from signing again. Removing the allowance roles on chain is what stops the AI.

### What the browser cannot promise

- Storage can be cleared by the browser under pressure or by the user from site settings. `persist()` is asked, and `false` is only a warning (`may_be_cleared`), never a refusal.
- A private window forgets everything when the session ends. There is no reliable way to detect one, and the same warning covers it.
- Non-extractable stops the key being copied off the device. It does not stop a script running on this origin from asking the key to sign, if that script can read IndexedDB. That is the same residual risk as a hacked front end.

### Running the tests

```sh
pnpm --filter @voxsol/web test src/features/allowance/test/device-key.test.ts src/features/allowance/test/device-store.test.ts
```

The tests use real WebCrypto Ed25519 keys and an in-memory store that clones on put and on get. `device-store.test.ts` opens the real wrapper with a fake `IDBFactory`, so the shared reopen runs. No test runs a real IndexedDB. Still untested in `device/store.ts`: opening when `indexedDB` itself fails, an aborted read, the put-if-absent and delete transactions (so `durability: 'strict'` never runs), the version-change handler, and an operation error that is not `InvalidStateError`. `canHoldDeviceKey` is tested only through an injected store opener; its real-open path is not. The lane report lists the line numbers.

## The gate

The gate is the only place an allowance exit can be signed. Setup's judge still calls `checkStoredCaps`, and that check is right. In a setup step it does not decide anything: `matchesSetupStep` runs first and is stricter, so a transaction that would fail the stored caps has already failed the step match. Removing only `checkStoredCaps` fails no setup test, and none is added that pretends otherwise. A permit is a frozen summary plus a private record of the unsigned bytes. The summary is what a screen can show. The bytes leave only through `signAllowance`, after `consumePermit`, and only the bytes that were simulated.

`summary.observed` is the simulation's own `ObservedChange`, copied and deep frozen. Screens describe it the way send and swap describe theirs. `leftBehind` comes from the plan, because the simulation does not say why an account stays, and `stuck` from the balances: tokens that can't come home, because the issuer froze them here or because the main wallet's own account can't take them. The plan leaves those out, so one bad token never keeps the others in. The fee comes from the ledger.

### The checks, in order

A later check never repairs an earlier refusal, and whatever throws on the way is a refusal too.

1. Read the account and its balances. A null read, or a read that throws, is `chain_unavailable`. That result is not tried again. Balances that couldn't be read (`balances: null`) stop nobody from stopping the AI: asking for both then gives the stop alone, with `continues`.
2. Before any simulation, the session has to be the root and the fee payer, and the wallet address has to match the config.
3. Plan a stop, a move home, or both. Unwrap is off when wrapped SOL is absent on that read. Unwrap and close are both off when the rent claimer is a different address: Swig error 61 refuses rent freed inside SignV2 that does not reach that claimer. A claimer of null is not someone else.
4. Compile the transaction. A throw from Kit is `malformed_transaction`.
5. Run the static checks: the programs, the compute budget, one signer, an empty signature slot, and the instructions inside SignV2.
6. Simulate those exact bytes, asking only about accounts the transaction names.
7. Check the config, then the ledger. Rent for an account that is not really open is its exempt minimum minus the lamports already sitting there, and never below zero. The fee is capped at one signature and 10,000 lamports. A stranger must not gain lamports or tokens. There is no SOL reserve on an exit: the reserve is for a later fee, and leaving is what it was saved for.
8. Mint the permit. A transient refusal, including `simulation_failed` and `simulation_unavailable`, is tried once more, and that second attempt reads the account again.

### The passkey comes first

A transaction lives about half a minute (150 blocks of 218 ms, measured 11 Dec 2026), and reading a sheet and finding a finger can take longer. The permit on the sheet is for reading. The tap calls `signAllowance` with nothing awaited before it, so the passkey still has the tap's gesture. After the passkey, `latest` reads the chain again and runs the same gate call with the same choices. It returns that new permit only when the call succeeds and `sameExit` says the exit shows the same. `sameExit` ignores `staleAtMs`, so a young permit is not a reason to skip the new read. If the exit changed, or the gate refused, `latest` returns null: the sheet shows the new facts and waits for a new tap. Submit `signed.value.permit` with `signed.value.bytes`, never the permit the sheet was already showing.

A permit carries the gate's own clock (`now`, which is `Date.now`), and nobody who uses it brings another. It is never signed more than 15 seconds after it was minted, and its signature is never sent more than 28 seconds after (`stale`: ask again). The sheet does not offer Confirm once `now` has passed `summary.staleAtMs`. It asks the gate again first.

### After the signature

An unresolved journal, or a corrupt one, blocks a later operation such as pay. It does not block an exit. A journal write that fails, or that takes longer than two seconds, does not block an exit either: the exit is sent with `journaled` false. The same failure blocks anything else, that transaction is not sent, and a write that finishes late is taken back. No read, write or delete of the journal is waited on for longer than two seconds, and making a journal never throws, even in a browser with no IndexedDB. The lock is for later operations. An exit does not take it. The pin and the feature flag are not consulted.

`ok: false` from submit means nothing was sent by that call; `already_sent` means an earlier call for the same permit did. `ok: true` means the transaction was posted, or may have been. Follow `sent` even when `journaled` or `accepted` is false, because the node can accept a transaction and then fail the reply. The signature comes from the signed bytes, not from the node's answer.

When a journal is passed, a settled verdict (`final`, `landed_failed`, `never` or `unconfirmable`) removes that signature only. `unconfirmable` counts because a signature that old cannot land any more; whether it did is for a fresh read of the account to show. A delete that throws, or never answers, does not hide the verdict. Resend with `resendAllowance(chain, sent)` and the stored bytes. Do not show the signature the node returned as if it were the one that was signed.

### From a screen

```ts
const gated = await gateStopAndHome(
  read,
  { unwrapSol, closeTokenAccounts },
  { chain, now: Date.now },
);
// Show gated.permit.summary. On the tap, with nothing awaited before it:
const signed = await signer.signAllowance(gated.permit, async () => {
  const again = await gateStopAndHome(
    read,
    { unwrapSol, closeTokenAccounts },
    { chain, now: Date.now },
  );
  if (!again.ok || !sameExit(again.permit.summary, gated.permit.summary)) return null;
  return again.permit;
});
// signed.value is { permit, bytes }. Submit that permit with those bytes, then follow result.sent.
// A stop notes this device's key inside latest, after the passkey. The float goes home, and the key is deleted, only after the stop is final.
```

## The way out, on screen

The screens live in `exit/`. `signed-in-view.tsx` keeps them mounted for a signed-in wallet, below the home cards, so leaving Home does not drop a stop that is still in progress. The section itself is fetched on its own (`features/auth/later-sections.tsx`), after the portfolio card has published. A signed-out page does not render it. A wallet with no allowance sees nothing: no heading and no empty state.

These files call `gateStop`, `gateMoveHome` and `gateStopAndHome`. They do not create an allowance and they do not spend from one. The first scan of a wallet with no allowance is `discoverAllowances`, twenty ids, which the chain splits into two `getMultipleAccounts` calls. Balances are not read when none of those accounts are ours.

For a stop, or a stop that also brings money home, nothing happens to the device key until the passkey has been given. The stop notes this device's key inside `latest`, after the passkey, and only for a role whose key is this device's key, loaded again on that Stop, and only for the journal's two seconds. A load that does not answer in that time is not treated as no key: the screen says the key may still be on this phone, and the exit continues. `latest` then re-reads and re-gates. After a stop that removed every permission is final, the device key sends its whole balance, less the network fee, to the main wallet. The key is deleted only when a scan taken fresh for that step shows that no role on the person's accounts may still use it (an account this version cannot read counts as one that may), and a balance read at or after the stop's or the sweep's settled slot (after a reload, at or after a fresh finalized slot) shows it empty. Every tap that sweeps or deletes acts only on its own fresh scan. A sweep that fails keeps the key, and the screen says how much of the fee money stayed on this phone, when that is known, and offers to bring it home. A sweep that cannot be confirmed keeps the key and says "We cannot tell yet whether that went through." A final sweep, sent here or resumed after a reload, that cannot show the key empty keeps it and says the key could not be removed, with a button to try again; a delete that fails says the same. If the key holds money again after the sweep, the screen says how much instead. That sentence hides while a permission may still use the key, and stays until the key is gone. A stop finished on this screen that left a permission does not sweep or delete. After a reload a resumed stop has no permit to say so, and it sweeps and deletes only behind the same guard: when no permission left may use this key. Another exit does not forget a key that stayed: only a delete that succeeds, or the store saying the key is gone, clears that sentence. The sentence that the key may still be on this phone shows only once a ready scan shows that no permission may still use the key. A dismissed passkey deletes nothing and says nothing about the key. A move home does not delete the key. A role this browser never held has no key here.

The sheet lists tokens the simulation left stuck in the allowance account, and it says when another step follows (`continues`). When the main wallet's SOL in the simulation is below the fee the permit names, the sheet says a little SOL is needed for the network fee and does not offer Confirm. The same sentence is used when the simulation fails and the main wallet holds less than one signature plus the priority cap (`EXIT_NETWORK_FEE`). A successful read of a missing wallet account counts as zero lamports, so that sentence still shows. A read that fails stays unknown and does not. A move home, or a stop that also brings money home, that closed an allowance token account and then failed on chain is offered again with closing off. Closing is read from those token accounts (`before.token` set and `after` null), not from `closedAccounts`, which lists only the main wallet. When the user had asked for both, Stop becomes the main button so the stop goes first. A role is "your AI" when its key is this device's key. Any other role is a permission on the wallet, with what that role can do, and Stop still removes it. `already_sent` follows the journal row for that allowance and does not send again. `journal_failed` means nothing was sent: the phone could not record the step, and the screen offers another try. A balance read that fails is `balances: null` on the facts, not a failed facts read, so Stop still runs.

On a settled scan, an open journal row is followed in the background, without locking Stop, and Check again follows one too, not only a rescan. A row whose exit landed while the tab was closed is followed, and a settled verdict clears it. Confirm stays usable while a quiet refresh is still running, as long as the permit on the sheet is inside its own life. `sameExit` after the passkey is what refuses a permit that no longer matches.

"The AI is off" waits until the finalized block height has passed the blockhash lifetime, 150 slots (`MAX_PROCESSING_AGE`) plus the send feature's 75, and a fresh scan that succeeded shows no roles. A recheck that cannot read the account keeps the checking state, says we could not check, arms the recheck again, and does not say the AI is off. A stop that was not confirmed says we cannot tell yet whether the AI was stopped, so treat it as still on. Bringing money home that was not confirmed keeps the sentence that the money is safe either way. Bringing money home does not wait for the recheck. A second permit is asked only after a stop is final, and only when the user asked for both, the permit says it continues, and the fresh scan shows money and no roles.

A figure on the sheet comes from the permit's simulation or from a chain read. The fee float is the lamports on this device's key, read from the chain, and the sheet says that SOL comes back to the wallet. Rent the simulation did not observe is described without a number. `describeBalanceDiff` is used when the portfolio currency is INR. Any other currency is written beside the exact amount, because that library only values INR, and a missing price would say the price is unavailable.

A corrupt journal row is not offered a dismiss. The journal keeps that row, and reports the signature when it can still read one. The screen does not follow that signature, so dismiss stays unreachable. A follow removes the row only once the chain shows it settled. A good row beside it stays, and still blocks a later pay. An operation this version does not know is kept as well: it is not damage, an exit still proceeds, and a later pay stays blocked.

## Paying what Claude asked for

A payment or swap opened from a request (`requestId` in `spend/offer-props.ts`) claims that request before it is sent. The phone signs, writes its journal row, and posts the signature and the exact amount to `POST /api/allowance/claim`. What happens next depends on the answer (`claimAsk`):

- **claimed**, or already claimed by the same signature: the payment is sent. The form and Home hear of it at once (`onClaim`), so neither offers the request again.
- **refused** (taken back, run out, answered elsewhere, another amount, or the operator's pause): nothing is sent, and the row goes.
- **lost** (no answer): nothing is ever sent, because the server may have stored the claim. The row stays until the transaction can no longer land, and the screen then says that nothing left the allowance.

The server never takes the phone's word that a request was paid: it reads the finalized transaction and compares it with what was claimed (`server/landed-read.ts`), when the phone says so, when the inbox or Claude's tools are read, and in the daily job. A claim that never landed is let go after ten minutes.

`test/claim-page.test.tsx` presses all of this through: the whole app, Claude's own route, a real Postgres and the real Swig program.

## A swap's price

The gate holds what a route is sure to give to the bound the main wallet's swaps have (`gate/spend-finish.ts`, `swap/rate-bound.ts`): at most 100 basis points under the market plus the feed's confidence with SOL, 30 between USDC and USDT, and no Jupiter fee to explain any of it. What a route is sure of is its quote less its slippage, so the slippage is named in the ask (`spend/route-ask.ts`): 50 with SOL, 10 between the two dollar tokens. Left to Jupiter's default of 50, every swap between those two was refused until 24 Dec 2026, which only a real quote could show. Measured that day: 3 and 18 basis points under the market between them, 37 to 65 with SOL.

A route whose simulation fails is asked for again without its exchanges, three builds at most. Any other refusal ends there, with its reason in words (`notSentWords` in `spend/offer-model.ts`).

## What LiteSVM has shown

A payment lands on the real Swig program in LiteSVM, through this app's gate. So does a swap, over a stand-in for Jupiter's program that runs its `route_v2` (`test/trade-page.test.tsx`, pressed through from the form to Activity, with routes that steal, fail or pay too little). `apps/web/live/allowance-all.live.ts` does it with Jupiter's own quotes, on a copy of the pools and programs those routes touch: setup, a pay, swaps of SOL to USDC and of USDC to USDT and back, Stop, the fee float home, and Move home, through this same gate. It signs nothing on mainnet.
