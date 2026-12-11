# spoken-preview

Turns a simulated balance change into sentences a person can check before they sign: in Hindi or English, as on-screen text or as words for text-to-speech.

The workspace package stays private (`"private": true`). The app imports this package's source (`./src/index.ts`), not a build. `pnpm --filter @voxsol/spoken-preview build:package` writes the public package, named `spoken-preview`, into `dist/`, which git ignores. The page npm will show is `npm/README.md`. This file is the one for people working in the repo.

## Example

```ts
import { TOKENS } from '@voxsol/intents/tokens';
import { describeBalanceDiff, type BalanceDiff } from '@voxsol/spoken-preview';

const diff: BalanceDiff = {
  movements: [
    {
      mint: TOKENS.SOL.mint,
      baseUnits: 1_000_010_000_000n, // 1,000.01 SOL in lamports
      direction: 'out',
      value: { amount: 15_000_000, currency: 'INR' },
      counterparty: {
        kind: 'contact',
        name: 'Mummy',
        address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      },
    },
  ],
  networkFee: { lamports: 5000n, value: { amount: 0.03, currency: 'INR' } },
};

describeBalanceDiff(diff, 'en', 'text');
// You send 1,000.01 SOL (about ₹1,50,00,000) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03).

describeBalanceDiff(diff, 'hi', 'text');
// आप Mummy (7xKX…gAsU) को 1,000.01 SOL (लगभग ₹1,50,00,000) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।

describeBalanceDiff(diff, 'en', 'speech');
// You send at most one thousand and one Sol, about one crore fifty lakh rupees, to Mummy. Network fee,
// zero point zero zero zero zero zero five Sol, about three paise.

describeBalanceDiff(diff, 'hi', 'speech');
// आप Mummy को ज़्यादा से ज़्यादा एक हज़ार और एक सोल, यानी लगभग एक करोड़ पचास लाख रुपये, भेजेंगे। नेटवर्क फ़ीस
// शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी।
```

A swap sends its outgoing tokens to `{ kind: 'swap', venue: 'Jupiter' }` and lists what arrives with `direction: 'in'`: "You swap 0.5 SOL (about ₹3,450) on Jupiter and receive at least 41.236612 USDC (about ₹3,812)." It can also carry a `routingFee` (a token amount and its value), which adds "Routing fee: 0.041234 USDC (about ₹4)." When nothing moves but the fee: "No tokens leave or arrive. You pay only the network fee: 0.000005 SOL (about ₹0.03)."

A send to someone with no account for the token yet also opens one for them, and the SOL that account holds stays with them: it is neither a network fee nor refunded to the sender. `accountDeposit` states it apart and says whose account it is: "Opening Mummy's USDC account costs 0.00148844 SOL (about ₹0.11), which stays in Mummy's account." In Hindi: "Mummy का USDC खाता खोलने में 0.00148844 SOL (लगभग ₹0.11) लगेंगे, जो Mummy के खाते में ही रहेंगे।" A swap that opens the user's own account for what arrives says: "Opening your USDC account costs 0.00148844 SOL (about ₹0.11), which stays in that account." (Hindi: "आपका USDC खाता खोलने में … लगेंगे, जो आपके उसी खाते में रहेंगे।")

## Input

| Field                       | What it holds                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `movements[]`               | Every token that leaves or arrives: `mint`, `baseUnits` (a `bigint`), `direction`, `value`                                                                                            |
| `mint`                      | A mint from the token list in use. The default list is `@voxsol/intents`. SOL, native or wrapped, uses `WRAPPED_SOL_MINT`                                                             |
| `direction: 'out'`          | Needs a `counterparty`: `{ kind: 'contact', name, address }` or `{ kind: 'swap', venue }`                                                                                             |
| `direction: 'in'`           | The minimum the transaction guarantees. Takes no counterparty                                                                                                                         |
| `value`                     | `{ amount, currency: 'INR' }`, an estimate read with "about", or `null` when no price is known                                                                                        |
| `networkFee`                | `{ lamports, value }`: the exact fee in lamports, read as SOL, and its value or `null`                                                                                                |
| `routingFee` (optional)     | `mint`, `baseUnits`, `value`                                                                                                                                                          |
| `accountDeposit` (optional) | `{ lamports, value, holder, mint }`: SOL that opens a token account for `mint`. `holder` is `recipient` (the contact the tokens go to keeps it) or `you` (the user's own new account) |

A token is named by its mint alone. The built-in preview reads its symbol and decimals from `@voxsol/intents`, and a describer reads the list it was given, so 1,000,000 base units of the USDC mint always read "1 USDC": no caller's metadata can make a payment sound 1,000 times smaller. An unknown mint is refused, and so is an amount that still carries a `symbol` or `decimals`.

The contact must be the one verified against the user's signed address book, with its name as `ContactName` gives it. Its name must pass `contactNameProblem` from `@voxsol/intents`, the same rule the model's intent passed, so a contact that can be chosen can always be confirmed. Speech names a contact by its name alone, so contact names must be unique in the address book.

## API

| Function                                     | What it returns                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `describeBalanceDiff(diff, lang, mode)`      | The full preview. `mode` is `text` (digits and ₹, for screens) or `speech` (all words)                     |
| `formatTokenAmount(amount)`                  | The exact amount: `{ mint: TOKENS.SOL.mint, baseUnits: 1000010000000n }` gives `1,000.01 SOL`              |
| `tokenAmountToWords(amount, lang, rounding)` | `zero point five Sol`; rounded, `at most one thousand and one Sol` (`up`) or `at least …` (`down`)         |
| `formatInr(value)`                           | Rupees with Indian grouping: `125000` gives `₹1,25,000`, `1234.5` gives `₹1,234.50`                        |
| `inrToWords(value, lang)`                    | `एक लाख पच्चीस हज़ार रुपये` (hi) or `one lakh twenty five thousand rupees` (en)                                |
| `assertNoAddressLike(text, options?)`        | `text` unchanged, or throws `AddressLikeOutputError`. `options` lists allowed `shortAddresses` and `names` |
| `shortAddress(address)`                      | `7xKX…gAsU`, the only form of an address a screen preview shows                                            |
| `createDescriber(list)`                      | The same three readers, bound to `list` for their whole life                                               |
| `defaultTokenList()`                         | A copy of SOL, USDC and USDT, so a caller can add tokens beside them                                       |
| `WRAPPED_SOL_MINT`                           | Wrapped SOL. A non-zero network fee is lamports of this mint, at 9 decimals                                |

`lang` is `en` or `hi`. Spoken ticker names for the built-in tokens are in `TICKERS`, whose keys must match `TOKEN_SYMBOLS` from `@voxsol/intents`. A describer uses the spoken names on its own list.

## Rules it follows

- **Text is exact.** Amounts come from integer base units with no floating point: trailing zeros trimmed, Indian grouping, so 1,000.01 SOL reads "1,000.01 SOL", never "1,001 SOL".
- **Speech says when it rounds.** Speech keeps at most 4 significant digits below 1,000 tokens and whole tokens from 1,000 up. Money leaving (fees included) rounds up and, when the figure is not exact, says "at most" ("ज़्यादा से ज़्यादा"). Money arriving rounds down; it is the guaranteed minimum, so it always reads "at least" ("कम से कम"). An exact figure leaving gets no qualifier.
- **Rounding never depends on the browser.** It happens on the bigint base units. `Intl.NumberFormat` only groups a whole number passed as a bigint and supplies the decimal separator; `roundingMode`, which older browsers ignore, is never used.
- **The recipient is part of the confirmation.** Text shows the contact's name and short address ("Mummy (7xKX…gAsU)"); speech says the name. Two contacts never get the same text or speech, as long as their names differ.
- **Fees.** The network fee is stated in SOL with its value, or "price unavailable" when the value is `null`. "No tokens leave or arrive" and "no network fee" are separate sentences, so a fee-only transaction still says what it costs. A deposit that opens a token account gets its own sentence after the fees, rounded up in speech like a fee.
- **About rupees.** Values are estimates: whole rupees from ₹1 up and paise below that; anything under a paisa reads "less than ₹0.01".
- **Indian numbers.** Lakh and crore in both languages, never million. Decimals are read digit by digit after "point" or "दशमलव": `2.05` is "two point zero five". Nothing can be misheard as more: Hindi says "एक सौ" after any larger group (1,100 is "एक हज़ार एक सौ"), and a final 1 to 99 after thousand, lakh or crore takes "and" or "और" (1,00,050 is "one lakh and fifty", never "one lakh fifty", which sounds like 1,50,000). In Hindi, paise after such an "और" follow without a second one: "एक हज़ार और एक रुपये पचास पैसे".
- **Speech mode** contains no digits or symbols, so text-to-speech cannot misread them. Tickers are spelled out from a fixed map.
- **No addresses.** Every output passes a guard that throws on a run of 32 or more base58 characters (the pattern from `@voxsol/intents`) or on any abbreviated address. Text may show exactly the short addresses of its verified recipients; speech shows none. The recipients' names are checked with `contactNameProblem` instead, which refuses any address in a name, split up or abbreviated, so a long real name such as "AnantharamanVenkataramanKrishnan" reads out while a full address, with or without digits, never does. A swap venue gets no such exemption.
- **Strict inputs.** A missing field or a wrong type throws a `TypeError`, and so does a `symbol` or `decimals` field on an amount; a negative or zero amount, an amount above the u64 maximum, a mint outside the registry, an unknown language, mode or currency, an invalid address, or a name that fails `contactNameProblem` throws a `RangeError`. A `null` valuation never throws. Errors never repeat a name, an address or a mint. `AddressLikeOutputError` is kept for output that fails the guard.
- **One private copy.** `describeBalanceDiff` copies the diff once and validates and renders that copy, so an object whose fields answer differently on each read cannot show validation one token and the user another.
- **Native and wrapped SOL share one mint.** Both read "SOL" and both use the wrapped SOL mint. The code that builds a diff from a simulation must net the native lamports against the wrapped SOL token account into one SOL movement, and keep the network fee out of that movement, or the preview states an amount twice.

## Another token list

`describeBalanceDiff`, `formatTokenAmount` and `tokenAmountToWords` keep the built-in registry, so a caller still cannot pass a symbol or decimals, and their sentences do not change. `createDescriber` is the one way to bind those three functions to a list supplied up front. Each entry is a mint, a ticker, decimals from 0 to 18, and spoken names in English and Hindi. The list is checked when the describer is made. The mint must be a Solana address. The ticker is an uppercase letter followed by up to nine uppercase letters or digits. A mint or a ticker cannot appear twice. Wrapped SOL, when the list includes it, must be the ticker `SOL` at 9 decimals, because a lamport is one billionth of a SOL. After that, an unknown mint throws, and a call still cannot pass a `symbol` or `decimals`.

A non-zero network fee, or a deposit that opens a token account, needs `WRAPPED_SOL_MINT` in the list. A zero fee does not. `defaultTokenList()` returns a copy of SOL, USDC and USDT, so a caller can keep them and add a token. Changing an entry after `createDescriber` does not change the describer: it copied the decimals.

```ts
import { createDescriber, defaultTokenList } from '@voxsol/spoken-preview';

const describe = createDescriber([
  ...defaultTokenList(),
  {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    decimals: 5,
    spoken: { en: 'Bonk', hi: 'बोंक' },
  },
]);

describe.formatTokenAmount({
  mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  baseUnits: 100_000n,
});
// 1 BONK
```

Number words come from [to-words](https://www.npmjs.com/package/to-words).
