# Test fixtures

Two Solana program binaries the tests load into LiteSVM. Nothing here is used at runtime by the app.

## `swig.so`: Swig, the build that was live on mainnet from 16 to 26 Dec 2026

Mainnet has run a newer build since 26 Dec 2026 (23:09 UTC). Swig has not published its source, so it is not committed here; the daily live check reads it from mainnet and runs the same tests against it (`../../README.md`, "The program tested, and the program on mainnet").

**Notice, as Swig's source states it** (`README.md`, License section, at the commit below):

> Copyright (C) 2025 Anagram Ltd.
>
> Swig is licensed under the GNU Affero General Public License v3.0. You can get a copy of the license at https://www.gnu.org/licenses/agpl-3.0.txt.
>
> Unless required by applicable law or agreed to in writing, software distributed under the license is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

- **License:** GNU Affero General Public License v3.0. The full text is in [`AGPL-3.0.txt`](AGPL-3.0.txt), copied from https://www.gnu.org/licenses/agpl-3.0.txt on 7 Dec 2026. This license applies to this binary only; the rest of VoxSol is MIT. The tests load the binary as data into a local virtual machine; nothing VoxSol ships links to or contains it.
- **Corresponding source:** commit `42f1662cbbc1505737861de274fb793b2e8d89e4` of https://github.com/anagrambuild/swig-wallet, at https://github.com/anagrambuild/swig-wallet/tree/42f1662cbbc1505737861de274fb793b2e8d89e4. Swig names it as the source of this build in its release `upgrade-12-42f1662cbbc1`.
- **Where the binary comes from:** the account `Bb6gN8CtkMXf7cfXKnWysmdBg5B8EZfP5kus5TsyH5Es` on Solana mainnet, which holds the deployed program, read on 24 Dec 2026. The account's 45-byte header and the empty space after the program are left out; the program itself is unmodified.
- **File SHA-256:** `536ca747a38d2f50b82422c4b5eabd6eb75473bdb1c16797bdac5825e56a3405` (485,680 bytes).
- **Executable hash** (SHA-256 with trailing zero bytes removed, the hash OtterSec and `solana-verify` compare): `c326833aaa77d69bade07c8104759f3fafde5467eeb98f78ffd2c5974607d89b`, the one `swig-live.json` names as its test copy.
- **[CHECK]** For a lawyer: whether committing this unmodified AGPL-3.0 binary to VoxSol's public MIT repository, with this notice, the license text and the link to its source, meets AGPL-3.0 section 6 (conveying object code with the corresponding source offered from a third-party server, section 6(d)) and section 5 (an aggregate with VoxSol's own code); and whether anything more is needed if the repository is ever distributed in another form.

To run the same tests against whatever is on mainnet now, run `pnpm --filter @voxsol/allowance test:live`.

## `swap-standin.so`: a stand-in for a swap program

- **What:** a 20 KB program VoxSol wrote for these tests. Its source is in [`../programs/swap-standin`](../programs/swap-standin). It is not Jupiter and contains no Jupiter code.
- **Behaviour:** mode 0 swaps: pulls `amount_in` of one token from the caller's account (the caller must sign) into a pool account, and pays `amount_out` of another token from a pool account owned by its PDA (seed `pool`) to any token account named in the instruction; accounts after the seventh are ignored, so a test can size it like a real route. Mode 1 behaves as a hostile program would: it calls any program with any accounts, passing on every signature it was lent. It also runs Jupiter's own `route_v2` instruction, so the transactions the app is offered can be carried out and not only read: it pulls the instruction's `in_amount`, pays its quoted output less what the pool's "market" account says (basis points, set by the test), and fails with Jupiter's error 6001 when that is more than the instruction's `slippage_bps` allows. The route's accounts are the ones Jupiter's IDL names, then four of the pool's own.
- **Built with:** `cargo build-sbf` (solana-cargo-build-sbf 3.1.11, platform-tools v1.52, rustc 1.89.0) against `pinocchio` 0.9.3, on 24 Dec 2026. Not a reproducible build; rebuild it from the source if you need to trust it.
- **SHA-256:** `aad966a0a44080e044d9d9e22259b7db40e9ab4a5d6ed3e78d1ccf0407ee506e` (20,520 bytes).
- **License:** MIT, like the rest of VoxSol.
