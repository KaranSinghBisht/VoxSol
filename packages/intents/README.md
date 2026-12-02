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
- `amount` is `{ value, unit }`: a positive number in `token`, `inr` or `usd`.
- `contact` is the name of a saved contact. It is normalized with NFKC and trimmed. A name is rejected if it holds control or invisible characters (newlines, zero-width characters, bidi controls, soft hyphens), a phone or account number, or anything shaped like a Solana address, even when spaces or dashes split it up.
- `reason` is one code from `UNKNOWN_REASONS`: `not_understood`, `unsupported_action`, `unknown_token`, `unknown_contact`, `needs_amount` or `ambiguous`. The web app turns it into a sentence in the user's language.

## One source of truth

- **Tokens.** `TOKEN_SYMBOLS` is the only token list. `@voxsol/spoken-preview` types its spoken ticker names against it, so adding a token here fails to compile until that package says how to pronounce it.
- **Addresses.** `containsAddressLike` (also exported from `@voxsol/intents/address`, without zod) holds the only copy of the address pattern. The spoken-preview output guard uses it.

## Strict tool use

`INTENT_JSON_SCHEMAS` holds one JSON Schema per intent, generated from the zod schemas and shaped for strict tool use: every object has `additionalProperties: false` and lists all its properties as required, and the schemas use only `type`, `properties`, `required`, `additionalProperties`, `description`, `const` and `enum`. Each schema pins its `type` as a constant, so a tool input parses directly with `Intent`.

Strict tool use rejects keywords such as `minLength` or `exclusiveMinimum`, so those limits are left out of the JSON Schemas. `Intent.parse` still enforces them, along with the contact checks above: parse every tool input before acting on it.
