# Test fixtures

Two Solana program binaries the tests load into LiteSVM. Nothing here is used at runtime by the app.

## `swig-upgrade-11.so`: Swig, release `upgrade-11-c64127837995`

**Notice, as Swig's source states it** (`README.md`, License section, at the commit below):

> Copyright (C) 2025 Anagram Ltd.
>
> Swig is licensed under the GNU Affero General Public License v3.0. You can get a copy of the license at https://www.gnu.org/licenses/agpl-3.0.txt.
>
> Unless required by applicable law or agreed to in writing, software distributed under the license is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

- **License:** GNU Affero General Public License v3.0. The full text is in [`AGPL-3.0.txt`](AGPL-3.0.txt), copied from https://www.gnu.org/licenses/agpl-3.0.txt on 7 Dec 2026. Swig's repository states the license in its `README.md` and in `program/Cargo.toml` and `state/Cargo.toml` (`license = "AGPL-3.0"`); it has no LICENSE file. This license applies to this binary only; the rest of VoxSol is MIT. The tests load the binary as data into a local virtual machine; nothing VoxSol ships links to or contains it.
- **Corresponding source:** commit `c64127837995818ef5d1e161bbc367391a1b5765` of https://github.com/anagrambuild/swig-wallet, at https://github.com/anagrambuild/swig-wallet/tree/c64127837995818ef5d1e161bbc367391a1b5765.
- **Where the binary comes from:** the `swig.so` asset of the release https://github.com/anagrambuild/swig-wallet/releases/tag/upgrade-11-c64127837995, downloaded on 7 Dec 2026, unmodified. Built by Swig's release workflow with `solana-verify` 0.5.2 (`--library-name swig --arch v3`, base image `solanafoundation/solana-verifiable-build@sha256:12fd4c0a0790f0fc41ef74b0cdb6bccc167ba6137eb1adb749bac649481c86bd`), per the release's `verification.json`.
- **File SHA-256:** `3991e3ee04c17238f47baafa73285b4fc65c41ac88aeb396134b950442886a8e` (436,064 bytes), matching the release's `swig.so.sha256`.
- **Executable hash** (SHA-256 with trailing zero bytes removed, the hash OtterSec and `solana-verify` compare): `067f0e9f206869a4df8a3bb8fd9a81cc6d32c33b1741acca657230d5439dd27f`.
- **[CHECK]** For a lawyer: whether committing this unmodified AGPL-3.0 binary to VoxSol's public MIT repository, with this notice, the license text and the link to its source, meets AGPL-3.0 section 6 (conveying object code with the corresponding source offered from a third-party server, section 6(d)) and section 5 (an aggregate with VoxSol's own code); and whether anything more is needed if the repository is ever distributed in another form.

This is **not** the program live on mainnet today. The package README compares the two and explains why the committed fixture is the published release. To run the same tests against the live program, run `pnpm --filter @voxsol/allowance test:live`.

## `swap-standin.so`: a stand-in for a swap program

- **What:** a 12 KB program VoxSol wrote for these tests. Its source is in [`../programs/swap-standin`](../programs/swap-standin). It is not Jupiter and contains no Jupiter code.
- **Behaviour:** mode 0 swaps: pulls `amount_in` of one token from the caller's account (the caller must sign) into a pool account, and pays `amount_out` of another token from a pool account owned by its PDA (seed `pool`) to any token account named in the instruction; accounts after the seventh are ignored, so a test can size it like a real route. Mode 1 behaves as a hostile program would: it calls any program with any accounts, passing on every signature it was lent.
- **Built with:** `cargo build-sbf` (solana-cargo-build-sbf 3.1.11, platform-tools v1.52, rustc 1.89.0) against `pinocchio` 0.9.3, on 7 Dec 2026. Not a reproducible build; rebuild it from the source if you need to trust it.
- **SHA-256:** `9ec4ff5aeac7d7dab18c29fc3031161e689d7f5ae9b50359964af63c34438cf6` (12,720 bytes).
- **License:** MIT, like the rest of VoxSol.
