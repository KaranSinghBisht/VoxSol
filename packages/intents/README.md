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

- `token`, `from` and `to` are tickers from `TOKEN_SYMBOLS` (SOL, USDC, USDT). `from` and `to` must differ.
- `amount` is `{ value, unit }`. `unit` is `token`, `inr` or `usd`. `value` is the amount as an exact decimal string, never a JavaScript number, so nothing is rounded before code resolves it: plain digits with at most one decimal point ("0.5", "200", "1000.01"), more than zero, at most 20 digits before the point and 18 after, with no sign, exponent, spaces, commas or leading zeros beyond "0.".
- `contact` is the name of a saved contact, as the user said it. It is normalized with NFKC and trimmed. A name is rejected if it holds control or invisible characters (newlines, zero-width characters, bidi controls, soft hyphens), a phone or account number, or a Solana address, even one split up by separators.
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

## Contact names

`ContactName` is an input-quality filter, not proof that a contact exists: only the lookup in the user's signed address book can establish that. Its address check, `containsHiddenAddress`, removes every character that is not a letter or a digit (spaces, dots, underscores, slashes, commas, invisible marks such as U+034F and U+FE0F), then flags a stretch of base58 only if it has at least one digit and decodes to exactly 32 bytes. Long real names such as "Papa ji Ravi Kumar Sharma Pune Chacha Tau" pass. About 1 in 1,700 addresses has no digit at all, which this filter lets through; the address-book lookup still rejects it.

## One source of truth

- **Tokens.** `TOKEN_SYMBOLS` is the only token list. `@voxsol/spoken-preview` types its spoken ticker names against it, so adding a token here fails to compile until that package says how to pronounce it.
- **Addresses.** `@voxsol/intents/address` (no zod) holds every address check: `containsAddressLike` (a strict check for output that must never show an address: any run of 32 or more base58 characters), `containsHiddenAddress` (for names), `isSolanaAddress` and a small `decodeBase58`. The spoken-preview output guard uses them.

## Strict tool use

`INTENT_JSON_SCHEMAS` holds one JSON Schema per intent, generated from the zod schemas and shaped for strict tool use: every object has `additionalProperties: false` and lists all its properties as required, and the schemas use only `type`, `properties`, `required`, `additionalProperties`, `description`, `const` and `enum`. Each schema pins its `type` as a constant, so a tool input parses directly with `Intent`.

Strict tool use rejects keywords such as `minLength` or `pattern`, so those limits are left out of the JSON Schemas: the amount's `value` is a plain string there, described for the model. `Intent.parse` still enforces every limit, along with the contact checks above: parse every tool input before acting on it, then resolve the amount with the mint's decimals.
