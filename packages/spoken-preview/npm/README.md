# spoken-preview

Give this package the balance changes a Solana transaction simulation reported. It returns a sentence a person can read before they sign, in Hindi or English, for a screen or for speech.

The sentence is filled in from those numbers and from a token list. It is not text a language model wrote.

## Install

```bash
npm install spoken-preview
```

The package needs Node.js 22. Its only dependency is `to-words`.

## Example

A simulation said the wallet will send 1.5 USDC and pay a network fee of 5,000 lamports. Pass amounts as integer base units. USDC has 6 decimals, so 1,500,000 base units is 1.5 USDC. `value` is your rupee estimate, or `null` when you have no price.

```ts
import { describeBalanceDiff, type BalanceDiff } from 'spoken-preview';

const simulation: BalanceDiff = {
  movements: [
    {
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      baseUnits: 1_500_000n,
      direction: 'out',
      value: { amount: 133, currency: 'INR' },
      counterparty: {
        kind: 'contact',
        name: 'Mummy',
        address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      },
    },
  ],
  networkFee: { lamports: 5_000n, value: { amount: 0.03, currency: 'INR' } },
};

describeBalanceDiff(simulation, 'en', 'text');
// You send 1.5 USDC (about ₹133) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03).
```

`text` is for a screen: exact digits, the rupee sign, and a short address. `speech` is words only, for a voice to read.

## Hindi

```ts
describeBalanceDiff(simulation, 'hi', 'text');
// आप Mummy (7xKX…gAsU) को 1.5 USDC (लगभग ₹133) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।

describeBalanceDiff(simulation, 'en', 'speech');
// You send one point five U S D C, about one hundred thirty three rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about three paise.

describeBalanceDiff(simulation, 'hi', 'speech');
// आप Mummy को एक दशमलव पांच यू एस डी सी, यानी लगभग एक सौ तैंतीस रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी।
```

## Your own token list

The built-in list is SOL, USDC and USDT on Solana mainnet. `createDescriber` binds the same three functions to a list you supply. Each entry is a mint, a ticker, decimals from 0 to 18, and how to say the ticker in English and Hindi. The list is checked when you create the describer: the mint must be a Solana address, the ticker must be 1 to 10 letters or digits, and a mint or a ticker cannot appear twice, in any mix of upper and lower case. After that, an unknown mint throws, and a call cannot pass its own `symbol` or `decimals`.

`defaultTokenList()` is the built-in three, so you can keep them and add a token. A non-zero network fee is always read as wrapped SOL (`So11111111111111111111111111111111111111112`, ticker `SOL`, 9 decimals), because a lamport is one billionth of a SOL. Put that mint in the list when a preview includes a fee. A list that leaves it out can still describe its own tokens when the fee is zero.

```ts
import { createDescriber, defaultTokenList } from 'spoken-preview';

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

Changing the array after `createDescriber` does not change the describer. The decimals it copied stay.

## What it refuses to say

- A mint that is not in the list throws. The caller cannot supply a symbol or a decimal count, so 1,000,000 base units of USDC cannot be made to read as 0.001 USDC.
- Speech never contains an address. A screen shows only the short form of a contact you already checked: the first four characters, an ellipsis, and the last four. Two contacts with the same name sound the same, so names in your address book need to be distinct.
- Speech rounds long amounts. Money leaving is then "at most" (Hindi: "ज़्यादा से ज़्यादा"). Money arriving is the guaranteed minimum, so it says "at least" (Hindi: "कम से कम"). An amount that did not need rounding has no such word.
- The package does not accept a sentence from a model and repeat it. You pass numbers. It writes the sentence.

## Limits

- Two languages: `en` and `hi`.
- Rupees are the only currency it speaks. `currency` must be `INR`.
- It returns a string. It does not include a browser voice or any audio. Pass the `speech` string to whatever reads aloud.
- The built-in list is three mainnet tokens. Anything else needs `createDescriber`.
