# The AI allowance in the browser

Two parts are built so far: finding and reading a user's allowance accounts, and the device key that will sign for them. Nothing in the app imports either yet (`ALLOWANCE_ENABLED` is false).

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
   Swig program (`findSwigAccounts`). Discovery reads all 256 config
   addresses over the browser's own RPC connection. Agave allows 100
   accounts in one `getMultipleAccounts`, so the read is three calls (100,
   100, then 56). A gap does not end the scan: an earlier absent account can
   hide a later allowance. Every account found is returned. `nextAbsent` is
   the lowest absent id, or null when all 256 are present.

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
has to be a native account. A frozen holding is listed on its own and is not
spendable, so a later plan can leave it out and still bring the rest home.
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
- `device/store.ts`: the thin IndexedDB wrapper. It opens `voxsol-allowance` (version 1, one object store `device-keys`, keyed by user id), does get, put-if-absent and delete, and writes with `durability: 'strict'`. A closed connection is reopened, and every caller shares that one opening. A failure drops the stored connection only when it is still the one that failed, then the operation tries once more.
- `device/persistence.ts`: `navigator.storage.persist()` and `persisted()`.
- `device/status.ts`: the problem codes and the result types.
- `enabled.ts`: `ALLOWANCE_ENABLED`, off.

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
