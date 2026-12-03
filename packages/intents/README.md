# @voxsol/intents

The only thing the model may return: a typed intent. Code turns an intent into a transaction; the model never produces addresses, raw transactions or free text.

| Intent          | Fields                       |
| --------------- | ---------------------------- |
| `get_portfolio` | none                         |
| `get_price`     | `token`                      |
| `quote`         | `from`, `to`, `amount`       |
| `swap`          | `from`, `to`, `amount`       |
| `send`          | `contact`, `token`, `amount` |
| `cancel`        | none                         |
| `unknown`       | `reason`                     |

- `token`, `from` and `to` are tickers from `TOKEN_SYMBOLS` (SOL, USDC, USDT), the token registry below. `from` and `to` must differ.
- `amount` is `{ value, unit }`. `unit` is `token`, `inr` or `usd`. `value` is the amount as an exact decimal string, never a JavaScript number, so nothing is rounded before code resolves it: plain digits with at most one decimal point ("0.5", "200", "1000.01"), more than zero, at most 20 digits before the point and 18 after, with no sign, exponent, spaces, commas or leading zeros beyond "0.".
- `contact` is the name of a saved contact, as the user said it. It is normalized with NFKC and trimmed. A name is rejected if it holds control or invisible characters (newlines, zero-width characters, bidi controls, soft hyphens), a phone or account number, or a Solana address: a whole one however it is split up, a piece of one a reader would recognize, or an abbreviated one such as "7xKX...gAsU".
- `reason` is one code from `UNKNOWN_REASONS`: `not_understood`, `unsupported_action`, `unknown_token`, `unknown_contact`, `needs_amount` or `ambiguous`. The web app turns it into a sentence in the user's language.

## Amounts in base units

`resolveBaseUnits(value, decimals)` turns a decimal string into integer base units (lamports for SOL, the smallest unit of an SPL token) for a mint with `decimals`, exactly, as a `bigint`. It never throws for a bad amount; it returns a typed failure instead:

| Result                                   | When                                                    |
| ---------------------------------------- | ------------------------------------------------------- |
| `{ ok: true, baseUnits }`                | `resolveBaseUnits('1000.01', 9)` gives `1000010000000n` |
| `{ ok: false, reason: 'too_precise' }`   | Finer than one base unit: `0.0000000001` SOL            |
| `{ ok: false, reason: 'zero' }`          | `0`, `0.000`                                            |
| `{ ok: false, reason: 'above_u64_max' }` | More than `U64_MAX` (18446744073709551615) base units   |
| `{ ok: false, reason: 'malformed' }`     | Not a plain decimal: `1e100`, `-1`, `01`, `.5`, `1,000` |

Trailing zeros after the point are not extra precision: `0.0000000010` SOL is 1 lamport. Compare resolved base units, never the strings, since "1.5" and "1.50" are the same amount. `resolveBaseUnits` throws a `RangeError` only when `decimals` is not a whole number from 0 to 255, which is a bug in the caller. `baseUnitsToDecimal(baseUnits, decimals)` goes the other way and gives the exact decimal string with trailing zeros trimmed.

These live in `@voxsol/intents/base-units` too, which has no dependencies.

## Token registry

`TOKENS` is the only place that says which tokens the beta supports, their mints on Solana mainnet and their decimals. It is frozen, so nothing can change a mint or its decimals at run time.

| Symbol | Mint                                           | Decimals | Name       |
| ------ | ---------------------------------------------- | -------- | ---------- |
| `SOL`  | `So11111111111111111111111111111111111111112`  | 9        | Solana     |
| `USDC` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | 6        | USD Coin   |
| `USDT` | `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` | 6        | Tether USD |

SOL is native, so it is priced and held as wrapped SOL: its mint is the wrapped SOL mint, and wrapped SOL balances count as SOL. `tokenForMint(mint)` gives the symbol for a mint, or `null` for any other mint (a lookalike, a different case, a trailing space). `isTokenSymbol(symbol)` says whether a string is a supported symbol. Resolve an amount with the decimals from here: `resolveBaseUnits(value, TOKENS[token].decimals)`.

The registry, `TOKEN_SYMBOLS` and the `TokenSymbol` type live in `@voxsol/intents/tokens` too, which has no dependencies.

## Contact names

`contactNameProblem(name)` is the one rule for contact names: `ContactName` parses the model's output with it, and `@voxsol/spoken-preview` checks the recipient it reads out with it, so a name that passes selection always passes confirmation, and a name one refuses the other refuses too. It returns `null` for a valid name, or the first rule the name breaks:

| Problem            | When                                                                          |
| ------------------ | ----------------------------------------------------------------------------- |
| `empty`            | Nothing left after trimming                                                   |
| `too_long`         | More than 64 characters                                                       |
| `hidden_character` | Control or invisible characters: newlines, zero-width characters, bidi marks  |
| `address`          | A Solana address: whole, a recognizable piece, or abbreviated ("7xKX...gAsU") |
| `long_number`      | Six or more digits, as in a phone or account number                           |
| `not_normalized`   | Not yet in the form `ContactName` gives a name: NFKC-normalized and trimmed   |

The rule is an input-quality filter, not proof that a contact exists: only the lookup in the user's signed address book can establish that. Its address check, `containsHiddenAddress`, removes every character that is not a letter or a digit (spaces, dots, underscores, slashes, commas, invisible marks such as U+034F and U+FE0F), then flags any stretch of base58 that decodes to exactly 32 bytes, digits or not. Long real names such as "AnantharamanVenkataramanKrishnan" and "Papa ji Ravi Kumar Sharma Pune Chacha Tau" pass, because only a run of 43 or more base58 characters can decode to 32 bytes; the address-book lookup stays the authoritative check. `containsAbbreviatedAddress` flags base58 on both sides of two or more dots (NFKC turns "…" into "..."), so "Neha.S" passes and "Mom..Dad" does not.

A name also may not hold a piece of an address: `containsAddressFragment` flags 20 or more address-looking characters in a row (once separators are removed) with at least one digit. It counts Latin letters, digits and letters of scripts with Latin lookalikes (Cyrillic, Greek and others), so neither a Cyrillic "х" nor an "l", "0", "O" or "I" can break a fragment into pieces too short to notice. Without it, a contact could be saved under the first 42 characters of the address its victim expects to pay. And `containsAbbreviatedAddress` treats any two dot-like marks, or a one-character ellipsis, between base58 as an abbreviation, with or without spaces: "7xKX ... gAsU", "7xKX···gAsU" and "7xKX⋯gAsU" are all refused, while "Prof. Sharma" passes.

The rule lives in `@voxsol/intents/contact-name` too, which needs no zod.

## One source of truth

- **Tokens.** `TOKEN_SYMBOLS` and `TOKENS` are the only token list and the only mints and decimals. `@voxsol/spoken-preview` reads every symbol and decimal count from them by mint, and types its spoken ticker names against them, so adding a token here fails to compile until that package says how to pronounce it. The web app's portfolio re-exports the same registry.
- **Contact names.** `contactNameProblem` is the only contact-name rule; see above.
- **Addresses.** `@voxsol/intents/address` (no zod) holds every address check: `containsAddressLike` (a strict check for output that must never show an address: any run of 32 or more base58 characters), `containsAbbreviatedAddress`, `containsHiddenAddress` and `containsAddressFragment` (for names), `isSolanaAddress` and a small `decodeBase58`. The spoken-preview output guard uses them.

## Strict tool use

`INTENT_JSON_SCHEMAS` holds one JSON Schema per intent, generated from the zod schemas and shaped for strict tool use: every object has `additionalProperties: false` and lists all its properties as required, and the schemas use only `type`, `properties`, `required`, `additionalProperties`, `description`, `const` and `enum`. Each schema pins its `type` as a constant, so a tool input parses directly with `Intent`.

Strict tool use rejects keywords such as `minLength` or `pattern`, so those limits are left out of the JSON Schemas: the amount's `value` is a plain string there, described for the model. `Intent.parse` still enforces every limit, along with the contact checks above: parse every tool input before acting on it, then resolve the amount with the registry's decimals for its token.
