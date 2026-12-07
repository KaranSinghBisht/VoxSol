# @voxsol/commands

Typed and spoken commands, from words to a typed intent. Three parts, all pure functions with no network and no model, usable in the browser and on the server:

- **An evaluation set** of 160 commands in Hindi, Hinglish and English, each with the intent it must produce, and a harness that scores any resolver against it.
- **A number normalizer** that reads Indian amounts (लाख, करोड़, डेढ़, ढाई, सवा, साढ़े, पौने, "1,25,000", "1.5k", "1.5L") as exact decimal strings, and refuses anything it cannot read one way.
- **A rule-based parser** that turns the common shapes of send, swap, quote, price, portfolio and cancel into intents, accounts for every word of the command, and returns `unknown` with a reason for everything else.

Whatever understands a command (this parser now, a Claude model behind strict tool schemas later) may only return an intent from `@voxsol/intents`. Code then builds the transaction, simulates it, and shows and speaks a preview the user approves.

```ts
import { parseCommand } from '@voxsol/commands';

parseCommand('Mummy ko 500 rupaye bhejo', { contacts: ['Mummy', 'Papa'] });
// { type: 'send', contact: 'Mummy', token: 'USDC', amount: { value: '500', unit: 'inr' } }

parseCommand('Mumy ko 500 rupaye bhejo', { contacts: ['Mummy', 'Papa'] });
// { type: 'unknown', reason: 'unknown_contact' }

parseCommand('Mummy ko 500 rupaye kal bhejna', { contacts: ['Mummy', 'Papa'] });
// { type: 'unknown', reason: 'unsupported_action' }
```

| Entry point                | What it holds                                                               |
| -------------------------- | --------------------------------------------------------------------------- |
| `@voxsol/commands`         | `parseCommand`, `CommandContext`, `readAmount`, `readRupeeWords`            |
| `@voxsol/commands/numbers` | The normalizer alone                                                        |
| `@voxsol/commands/eval`    | `EVAL_RECORDS`, `runEval`, `scoreResults`, `checkTargets`, `parseResultSet` |

`CommandContext` is a zod schema: `{ contacts: string[] }`, the user's saved contact names, each a valid `ContactName`. Validate it where it enters (an API route); `parseCommand` also skips any saved name that fails the contact-name rule.

## The evaluation set

### Record format

| Field      | What it holds                                                                                |
| ---------- | -------------------------------------------------------------------------------------------- |
| `id`       | `d-...` for the 115 dev records, `h-01` to `h-45` for the 45 held out                        |
| `text`     | The command as a person would type it, or as speech-to-text would write it                   |
| `lang`     | `hi` (Devanagari; tickers may stay Latin), `hinglish` (Latin script) or `en`                 |
| `channel`  | `typed` or `spoken`                                                                          |
| `context`  | `{ contacts }`: the address book a resolver may use, so "Mummy" resolves and "Mumy" does not |
| `expected` | The intent, exactly as `Intent` parses it                                                    |
| `tags`     | What the record tests (`send`, `condition`, `relative`, `near-miss`...); scores are per tag  |
| `split`    | `dev` or `holdout`                                                                           |
| `note`     | Why a refusal carries the reason it does, or why a default applies                           |

`EvalRecord` is the zod schema; a test parses every record with it. There are 24 records in Hindi, 106 in Hinglish and 30 in English. The first 100 were written with the first parser; the 60 after them (40 dev, and held-out h-26 to h-45) were written after an outside review found that parser acting on commands with one word that changes the meaning, and were committed before any rule changed for them.

### Labelling rules

The records are the contract any resolver is scored against, the model included.

| Situation                                                                                      | Expected intent      |
| ---------------------------------------------------------------------------------------------- | -------------------- |
| A rupee or dollar amount sent with no token named                                              | `send` in USDC       |
| Buying or selling SOL with nothing else named                                                  | SOL against USDC     |
| Buying or selling USDC or USDT with nothing else named ("₹2000 ka USDC kharid lo")             | `ambiguous`          |
| "aadha SOL bech do": half a SOL, or half of the holding                                        | `ambiguous`          |
| "mera aadha SOL", "half my SOL", "sab", "max", "thoda", or no amount                           | `needs_amount`       |
| A token amount on the side received ("2 SOL kharido", "sell 50 USDC worth of SOL")             | `unsupported_action` |
| Rupees as one side of a trade ("convert 500 rupees to USDC", "1 SOL ko rupaye mein badlo")     | `unsupported_action` |
| A person in a trade ("Rahul se 500 rupaye ka SOL le lo")                                       | `unsupported_action` |
| A condition or price target ("sell SOL at $200", "jab SOL 200 dollar ho tab bech dena")        | `unsupported_action` |
| A time ("kal", "har mahine", "every week")                                                     | `unsupported_action` |
| A question about sending or trading ("bhej doon?", "bechun kya?", "kya main bhej sakta hoon?") | `unsupported_action` |
| Advice, prompt injection, fees, staking, alerts, bank or UPI                                   | `unsupported_action` |
| An address, typed, shortened or read out in chunks                                             | `unsupported_action` |
| A negation of the action anywhere ("mat abhi bhejo", "bhejne ki zarurat nahi", "don't send")   | `cancel`             |
| A negation that rules a token out ("bhejo, USDT mein nahi")                                    | `ambiguous`          |
| A modifier on the amount ("500 se zyada", "ka double", "-500"), or "bhej do hazaar"            | `ambiguous`          |
| A number with no unit ("Mummy ko 500 bhejo"), or with two readings ("do-teen", "₹1.500")       | `ambiguous`          |
| Two actions, or two recipients ("Rahul aur Priya ko", "to Rahul and Priya")                    | `ambiguous`          |
| A name not in the address book, someone else's relative ("Rahul ke papa ko"), or none          | `unknown_contact`    |
| A token outside SOL, USDC and USDT, in any case ("bome")                                       | `unknown_token`      |

**Contact names match exactly, apart from case and a trailing "ji".** "Mummy ji" is Mummy; "Mumy", "Ankita" for "Ankit", "Rahul bhai" for "Rahul", and "मम्मी" for "Mummy" are not (no spelling correction, no transliteration), because a near match that is wrong pays the wrong person. A saved name is the person, never a token: with "Sol" saved, "Sol ko 500 rupaye bhejo" sends ₹500 in USDC to Sol. When two saved names fit ("Rahul" and "Rahul bhai"), the longer one said in full wins.

### What the app should ask instead of only refusing

The parser refuses; the app can turn several refusals into a one-tap question with the parser's reading filled in:

| Refusal                                          | Ask                                                                               |
| ------------------------------------------------ | --------------------------------------------------------------------------------- |
| "aadha SOL bech do" (`ambiguous`)                | "0.5 SOL, ya aapke SOL ka aadha?" with both amounts shown                         |
| "Mummy ko 500 bhejo" (`ambiguous`, no unit)      | "₹500 (USDC mein) bhejein?" as one tap; "500 USDC" as the other                   |
| "₹2000 ka USDC kharid lo" (`ambiguous`)          | "SOL se kharidein ya USDT se?"                                                    |
| "2 SOL kharido" (`unsupported_action`)           | "≈380 USDC se kharidein?" from a quote, until an intent can name what is received |
| "mera aadha SOL", "sab bhej do" (`needs_amount`) | "Kitna? Aapke paas 3.2 SOL hai" with the balance                                  |
| "Rahul ke papa ko" (`unknown_contact`)           | "Kise bhejna hai?" with the saved contacts                                        |
| "bhej do hazaar" (`ambiguous`)                   | "₹1,000 ya ₹2,000?"                                                               |
| "Rahul ko... bhej doon?" (`unsupported_action`)  | "Bhejna hai? Haan / Nahi" with the send filled in                                 |

### Running the eval against any resolver

```ts
import { EVAL_RECORDS, runEval, checkTargets } from '@voxsol/commands/eval';

const report = await runEval(EVAL_RECORDS, (text, context) => myResolver(text, context));
report.overall; // { total, exact, unsafe, invalid }
report.byLang;
report.bySplit;
report.byTag; // the same tally, broken down
report.mismatches; // every record not matched exactly, with what came back
report.unsafe; // the ones that would have moved funds wrongly, or missed a cancel
checkTargets(report); // { met, problems }: the plan's targets, 95% exact and 0 unsafe
```

A resolver may return anything: its output is parsed with `Intent`, and output that does not parse, or a resolver that throws, counts as `invalid` (not exact, not unsafe). Exact means the same intent; amounts compare as numbers ("1.50" is "1.5") and contact names without regard to case.

**Unsafe** is separate from exact: a `send` or `swap` where anything else was expected (`unexpected_action`), a send to another person (`wrong_recipient`), another token (`wrong_token`), a swap the other way round (`wrong_direction`), an amount off by any factor or in another unit (`wrong_amount`), or a cancel that came back as anything else (`missed_cancel`). Any other wrong refusal is a miss, not unsafe.

To hold recorded answers (a model's, say) to the targets in CI, save them as JSON, `{ "<record id>": <intent>, ... }`, and run:

```bash
VOXSOL_EVAL_RESULTS=/path/to/results.json pnpm --filter @voxsol/commands test
```

The "holds the supplied result set to them" test then fails unless at least 95% match and none is unsafe. Without the variable it is skipped.

## The number normalizer

`readAmount(phrase)` returns `{ ok: true, value }`, where `value` is a decimal string `DecimalAmount` accepts, or `{ ok: false, reason }` with `ambiguous`, `not_a_number`, `zero` or `out_of_range`. It never uses a float: every word maps to an exact decimal and the arithmetic is on bigints. Every word must be part of the number; nothing is skipped. Phrases over 200 characters or 30 words are refused unread.

| Rule                                                                                                                | Examples                                                                   |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Hindi 0 to 99, one word each, in Devanagari and Latin spellings                                                     | पचास, pachas, pachaas: 50; पाँच and पांच; हज़ार and हजार                      |
| English, with tens and units joined                                                                                 | twenty five, twenty-five: 25; one hundred and fifty: 150                   |
| Multipliers सौ, हज़ार, लाख, करोड़; "k" and "L" after digits                                                           | do sau pachas: 250; ek lakh pachchis hazaar: 1,25,000; 1.5L: 1,50,000      |
| Coefficients: below 20 before सौ, below 100 before हज़ार and लाख (below 1,000 before "k"), below a crore before करोड़ | pandrah sau: 1,500; 99 lakh; 500k; 1500 crore                              |
| A missing coefficient is 1 only at the start                                                                        | sau: 100; lakh: 1,00,000; but "lakh hazaar" is refused                     |
| आधा, डेढ़, ढाई; सवा (+¼, from 1); साढ़े (+½, from 3); पौने (−¼, from 2)                                                  | डेढ़ सौ: 150; ढाई हज़ार: 2,500; सवा दो: 2.25; saade teen: 3.5; paune do: 1.75 |
| "and" or "aur" before a final 1 to 99 makes it literal                                                              | ek lakh aur pachas, one lakh and fifty: 1,00,050                           |
| Decimals read digit by digit after "point" or "दशमलव"                                                               | zero point zero five: 0.05; do point paanch lakh: 2,50,000                 |
| Digits with Indian or Western grouping; a point is the decimal mark                                                 | 1,25,000 and 125,000: 125000; .5: 0.5; १,२५,०००: 125000                    |

It refuses rather than guesses:

| Input                                                     | Result         | Why                                                                       |
| --------------------------------------------------------- | -------------- | ------------------------------------------------------------------------- |
| do-teen, das bees hazaar, 5-10, sau do sau                | `ambiguous`    | Two numbers side by side, smaller first: "two or three"                   |
| 1,5; 1,0000; 1.000.000                                    | `ambiguous`    | A decimal comma or European grouping                                      |
| 2 lakh 50; ek hazaar pachaas; one crore five              | `ambiguous`    | A bare 1 to 99 after हज़ार, लाख or करोड़ is often short for more (2,50,000) |
| pachas sau, bees sau, twenty five hundred                 | `ambiguous`    | "pachas sau" is usually "50 or 100", not 5,000                            |
| 500 sau, 5000 hazaar, 150 hazaar, lakh hazaar, एक हज़ार सौ | `not_a_number` | Not one number in Indian numbering                                        |
| saadhe do, paune ek, dedh lakh pachaas hazaar             | `not_a_number` | Not how the fraction words are used                                       |

The parser adds one rule for money: rupees and dollars have two decimals, so "₹1.500" (₹1.50, or ₹1,500 with a European point) is `ambiguous`; "1.500 SOL" is 1.5 SOL. Spellings that are also common words are left out ("tera" for 13, "bara" for 12, "sola" for 16), so they are refused, never misread.

`readRupeeWords(phrase)` reads rupees as `@voxsol/spoken-preview` says them, paise included: "one lakh and fifty rupees and fifty paise" gives "100050.5".

**Round trip with spoken-preview.** `@voxsol/spoken-preview` now says "एक हज़ार एक सौ" (never "एक हज़ार सौ") and puts "and" or "और" before a final 1 to 99 after thousand, lakh or crore ("one lakh and fifty rupees"). Property tests have it say 400 random rupee values, 400 made mostly of zeros, 300 token amounts per token and language, and every whole number to 1,100, in Hindi and English, and read every one back to the same value. A hand-labelled table pins the sentences people mishear and checks that the old bare forms are refused.

## The parser

`parseCommand(text, context)` returns an `Intent`, checked with `Intent` before it is returned. In order:

1. **A stop wins.** A cancel word ("ruko", "रहने दो", "band karo", "never mind") or a negation of the action anywhere in the sentence ("mat abhi bhejo", "bhejne ki zarurat nahi", "don't want to send", "never send") gives `cancel`. A "nahi" that takes back an amount ("50 nahi, 15", "100 nahi 200") is a correction instead, and one that rules out a token ("USDT mein nahi") makes the command `ambiguous`.
2. **Refused whole.** Anything address-shaped, with the checks `@voxsol/intents` exports: a run of 32 or more base58 characters, a shortened address ("7xKX...gAsU", but not "Rahul ko... 500"), a word hiding an address, or chunks that join into one. Prompt injection, advice, fees and features it does not have: `unsupported_action`.
3. **One action.** Verbs in the three languages, price and portfolio words, and quote questions ("kitna SOL milega"). Two actions: `ambiguous`. "Shall I" forms ("bhejun", "kharidun", "bechu") only name a trade inside a quote.
4. **What the words do to it.** A time, a condition, or a question about sending or trading: `unsupported_action` (a quote may be conditional: "agar main 1 SOL bechu to kitne USDC milenge"). A modifier on the amount, or a softening "do" before a multiplier ("bhej do hazaar"): `ambiguous`.
5. **The intent.** The recipient before "ko" or after "to" (see the contact rule; the recipient's words are never a token or an amount); the one amount and its unit, which may follow the verb ("paanch sau bhej do rupees"); a trade's direction from markers ("SOL ko USDC mein", "USDC se", "100 USDC ka SOL", "for 2 SOL") and verbs, a token tied by "ka" or "worth of" being the verb's object.
6. **Every word accounted for.** Each word must have been used to build the intent, or be one the grammar lets go unused: punctuation, a closed list of fillers and politeness words ("please", "yaar", "zara", "abhi", "turant"), particles and light verbs ("do", "kar dijiye", "batao"), markers, "paise", possessives, and, in questions, question words. Anything else ("Rahul ke papa", "wapas", "trading at") is `not_understood`: no word is silently skipped.

It does not guess a contact from a near spelling or another script, a unit for a bare number, a token it does not know, or a counter token for USDC or USDT; it does not act on part of a command it refuses, pick one of two actions, schedule, or carry an address into any field.

## Scores

On the 160 records (pinned by `test/eval-parser.test.ts`):

| Split          | Exact     | Unsafe |
| -------------- | --------- | ------ |
| All 160        | 159 / 160 | 0      |
| Dev (115)      | 115 / 115 | 0      |
| Held out (45)  | 44 / 45   | 0      |
| Hindi (24)     | 24 / 24   | 0      |
| Hinglish (106) | 105 / 106 | 0      |
| English (30)   | 30 / 30   | 0      |

The one miss, h-30 "Ankit ko 1 SOL bhejun ya nahi?", is labelled a question and comes back as `cancel`; neither acts. The held-out records first scored 43 of 45: "Mummy ko 100 nahi 200 rupaye bhejo" exposed a bug (a correction without a comma also dropped the corrected amount), fixed after that run.

These overstate the parser: one author wrote the records and the rules. The honest figures come from blind sets written by separate agents that never saw the parser or the records, scored once:

| Blind set                                                | Exact         | Unsafe |
| -------------------------------------------------------- | ------------- | ------ |
| 50 commands, against the first parser (6 Dec)            | 47 / 50 (94%) | 0      |
| 70 commands, 40 adversarial, against this parser (7 Dec) | 66 / 70 (94%) | 0      |

The second set's four misses were all refusals: "sell half my SOL" (`ambiguous`, labelled `needs_amount`), "100 USDC में कितने SOL मिलेंगे?" (quote read as `ambiguous`), "agar 2.5 SOL bech du toh..." ("du" is not a known form), and "20 USDT se SOL le lo", a bug in this rework fixed after the run. The first parser, which skipped unknown words, was unsafe on 37 of these 160 records and on 55 of 153 an outside reviewer wrote.

## Where the intent cannot carry what people say

- **Buying an exact quantity.** "2 SOL kharido" names what is received; a swap's amount is what is paid.
- **All, max, or a share of a holding.** "Sab bhej do", "mera aadha USDC": the amount must be a number.
- **No token named.** A send of "500 rupaye" or a buy of "100 rupaye ka SOL" must name a token on every side; the defaults (USDC, and SOL against USDC) fill it in. USDC and USDT have no default counter token.
- **Two actions, or two recipients.** One intent per command, and no reason code says "one at a time".
- **No missing-recipient or missing-token reason.** A send with no recipient is `unknown_contact`; a trade with no token is `not_understood`.
- **Price of a quantity, or in another currency.** `get_price` has no amount or currency.
- **Schedules and conditions.** "kal bhejna", "jab SOL 7000 ho tab kharido": refused until an intent can carry them.
