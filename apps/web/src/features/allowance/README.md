# The device key

The AI may spend only inside an on-chain allowance. The key that signs for it lives on the user's device, not on any server. This slice builds that key. Later slices use it; nothing in the app imports these files yet (`ALLOWANCE_ENABLED` is `false`).

## What it is

One Ed25519 key pair per user, per browser profile, generated in the browser as a non-extractable key and kept in IndexedDB. `loadDeviceSigner` and `createDeviceSigner` return a small signer wrapper that exposes only an address and `signTransactions`, never the key pair. The wrapper is frozen, and it has no way to reach the CryptoKey. The store's `get` still returns the key pair to other code on this origin. Before every signature the wrapper reads the store again and re-runs the same checks a load runs, signing only while a valid record is still there and its derived address is the wrapper's own. A signer handed out before Stop AI, or before a delete-and-recreate, therefore stops signing: the key in the store is the only key.

## Where it lives

- `device/key.ts`: create, load and delete, the capability probe, and the signer wrapper. Every rule lives here and is tested against the in-memory fake.
- `device/store.ts`: the thin IndexedDB wrapper. It opens `voxsol-allowance` (version 1, one object store `device-keys`, keyed by user id), does get, put-if-absent and delete, and writes with `durability: 'strict'`. A closed connection is reopened, and every caller shares that one opening. A failure drops the stored connection only when it is still the one that failed, then the operation tries once more.
- `device/persistence.ts`: `navigator.storage.persist()` and `persisted()`.
- `device/status.ts`: the problem codes and the result types.
- `enabled.ts`: `ALLOWANCE_ENABLED`, off.

## The capability probe

`canHoldDeviceKey()` runs one full round trip: generate a non-extractable pair, store it, read it back, sign a fixed message with the private key that came back, verify with the public key that came back, then delete the record. Each probe uses its own record id, a reserved prefix plus `crypto.randomUUID()`, so two tabs probing together cannot delete each other's record. Any failure, including opening the store, answers `false`, never an exception, and the answer is cached for the page load. There is no fallback: no JavaScript Ed25519, no exportable key, no key made from bytes.

## Signing

`signTransactions` decodes each transaction's message bytes with Kit's compiled transaction message decoder. It signs only when this key's address is one of that message's required signers. Bytes that do not decode, and a message that decodes but does not name this key, are refused with `DeviceKeyCannotSignError`. Nothing in the batch is signed. Each signature dictionary is frozen.

If the stored key cannot be used, signing throws `DeviceKeyUnavailableError` instead. Its `problem` is the same code a load would return (`absent`, `storage_unavailable`, `mismatched_pair`, and the rest), so a later screen can tell a missing key from a store that only failed for a moment. The message on the error is fixed and carries none of the store's own text.

## Problem codes

- `unsupported`: this browser cannot generate or use a non-extractable Ed25519 key.
- `storage_unavailable`: the store refused a put, get or delete round trip. Nothing was kept or removed.
- `extractable`: a stored private key can be read out. The signer is refused, never used.
- `mismatched_pair`: the stored public key is not the private key's own, so the address would be one this device cannot sign for.
- `absent`: there is no key for this user on this device. A signer whose stored key was replaced by a different address also reports `absent`: the key that signer was for is gone.
- `invalid_user_id`: an empty id, or one starting with the probe's reserved prefix. The store is never touched.
- `invalid_record`: the record is not a real Ed25519 key pair. Both halves must be `CryptoKey`s with the right type, algorithm and usage, and a private half whose export rejects with exactly the non-extractable error.

## Persistence

`navigator.storage.persist()` is asked once when a key is created, and `navigator.storage.persisted()` is read on every load. `false`, a rejection or a missing answer from either is reported as `may_be_cleared`, never as a refusal. Only a failed store round trip refuses.

## Deleting

`deleteDeviceKey` deletes the record first and reports `{ ok: true }`, or `{ ok: false, problem: 'invalid_user_id' | 'storage_unavailable' }`, and never rejects. Telling other tabs is best effort: it posts `{ userId, deleted: true }` on a `BroadcastChannel` named `voxsol-allowance`, a missing or failing channel is ignored, and a channel this call opened is closed after posting. Nothing keeps a signer in a module variable or any cache that outlives one call.

A signature already returned, and a signature still in flight when the delete commits, are not undone. Deleting the key stops this device from signing again. Removing the allowance roles on chain is what stops the AI.

## What the browser cannot promise

- Storage can be cleared by the browser under pressure or by the user from site settings. `persist()` is asked, and `false` is only a warning (`may_be_cleared`), never a refusal.
- A private window forgets everything when the session ends. There is no reliable way to detect one, and the same warning covers it.
- Non-extractable stops the key being copied off the device. It does not stop a script running on this origin from asking the key to sign, if that script can read IndexedDB. That is the same residual risk as a hacked front end.

## Running the tests

```sh
pnpm --filter @voxsol/web test src/features/allowance/test/device-key.test.ts src/features/allowance/test/device-store.test.ts
```

The tests use real WebCrypto Ed25519 keys and an in-memory store that clones on put and on get. `device-store.test.ts` opens the real wrapper with a fake `IDBFactory`, so the shared reopen runs. No test runs a real IndexedDB. Still untested in `device/store.ts`: opening when `indexedDB` itself fails, an aborted read, the put-if-absent and delete transactions (so `durability: 'strict'` never runs), the version-change handler, and an operation error that is not `InvalidStateError`. `canHoldDeviceKey` is tested only through an injected store opener; its real-open path is not. The lane report lists the line numbers.
