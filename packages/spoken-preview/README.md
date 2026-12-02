# spoken-preview

Turns a simulated balance change into a sentence a person can check before they sign: in Hindi or English, in rupees, as on-screen text or as words for text-to-speech.

The package is private for now (`"private": true`). It will be published to npm under the MIT license once its API settles.

## Example

```ts
import { describeBalanceDiff } from '@voxsol/spoken-preview';

const diff = {
  leaving: [{ symbol: 'SOL', amount: 0.5, inr: 3450 }],
  arriving: [{ symbol: 'USDC', amount: 41.2, inr: 3812.2 }], // the minimum you will receive
  networkFeeInr: 1.2,
} as const;

describeBalanceDiff(diff, 'en', 'text');
// You send 0.5 SOL (about ₹3,450) and receive at least 41.2 USDC (about ₹3,812). Network fee about ₹1.

describeBalanceDiff(diff, 'hi', 'text');
// आप 0.5 SOL (लगभग ₹3,450) भेजेंगे और कम से कम 41.2 USDC (लगभग ₹3,812) पाएंगे। नेटवर्क फ़ीस लगभग ₹1 लगेगी।

describeBalanceDiff(diff, 'en', 'speech');
// You send zero point five Sol, about three thousand four hundred fifty rupees, and receive at least
// forty one point two U S D C, about three thousand eight hundred twelve rupees. Network fee about one rupee.

describeBalanceDiff(diff, 'hi', 'speech');
// आप शून्य दशमलव पांच सोल, यानी लगभग तीन हज़ार चार सौ पचास रुपये, भेजेंगे और कम से कम इकतालीस दशमलव दो
// यू एस डी सी, यानी लगभग तीन हज़ार आठ सौ बारह रुपये, पाएंगे। नेटवर्क फ़ीस लगभग एक रुपया लगेगी।
```

A diff can also carry a `routingFee` (a token, an amount and its rupee value), which adds a sentence such as "Routing fee 0.04124 USDC (about ₹4)." When a token has no price, pass `inr: null` and the preview says "price unavailable" ("कीमत उपलब्ध नहीं").

## API

| Function                                              | What it returns                                                                        |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `formatInr(value)`                                    | Rupees with Indian grouping: `125000` gives `₹1,25,000`, `1234.5` gives `₹1,234.50`    |
| `inrToWords(value, lang)`                             | `एक लाख पच्चीस हज़ार रुपये` (hi) or `one lakh twenty five thousand rupees` (en)            |
| `formatTokenAmount(amount, symbol, rounding?)`        | `0.5 SOL`, `1,25,000 USDC`                                                             |
| `tokenAmountToWords(amount, symbol, lang, rounding?)` | `zero point five Sol`, `इकतालीस दशमलव दो यू एस डी सी`                                   |
| `describeBalanceDiff(diff, lang, mode)`               | The full preview. `mode` is `text` (digits and ₹, for screens) or `speech` (all words) |
| `assertNoAddressLike(text)`                           | `text` unchanged, or throws `AddressLikeOutputError`                                   |

`lang` is `en` or `hi`. `rounding` is `up`, `down` or `nearest` (the default). Supported tickers are in `TICKERS`, whose keys must match `TOKEN_SYMBOLS` from `@voxsol/intents`.

## Rules it follows

- **Never promise more.** Token amounts keep at most 4 significant digits below 1,000 and no decimals from 1,000 up. What leaves the wallet, fees included, rounds up; what arrives rounds down, so a minimum of 41.2366 USDC reads "at least 41.23".
- **About rupees.** Rupee values are approximate: whole rupees from ₹1 up and paise below that; anything under a paisa reads "less than ₹0.01".
- **Indian numbers.** Lakh and crore in both languages, never million.
- **Decimals** are read digit by digit after "point" or "दशमलव": `2.05` is "two point zero five".
- **Speech mode** contains no digits or symbols, so text-to-speech cannot misread them. Tickers are spelled out from a fixed map.
- **No addresses, ever.** Every output passes a guard that throws on a run of 32 or more base58 characters, using the pattern from `@voxsol/intents`.
- **Strict inputs.** Unknown tickers, languages, modes and rounding directions, and negative, NaN or infinite numbers, throw a `RangeError`. A negative zero prints as zero.

Number words come from [to-words](https://www.npmjs.com/package/to-words).
