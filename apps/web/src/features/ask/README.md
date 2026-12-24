# Ask

One box on Home: type a payment, a swap, or a question about a price or a balance, in English, Hindi or Hinglish. Words heard by voice come here too (`ask-heard.tsx`) and are taken exactly as if they had been typed.

## Who reads the words

1. **The rules** (`@voxsol/commands`), in this browser, at once and free. On the 160 test commands they are right every time and never unsafe.
2. **A language model**, only when the rules answer `not_understood`: Sarvam 105B, through `POST /api/ask/read`. If the rules refuse for a reason (a missing amount, two people, an address, an unsaved name), that stands, and the model is not asked. An unsaved name that sounds like exactly one contact is the exception, and needs no model: "मम्मी" for a contact saved as Mummy is asked about first (`suggestedByEar` in `suggest.ts`, `nearName` in `@voxsol/commands`), then goes the way of a suggestion below.

The model cannot be first. On 15 Dec 2026 it read 103 of the same 160 commands exactly and got 17 unsafely wrong, such as "Mummy ko 500 bhejo" as 500 dollars. With reasoning on it was worse (65 exact). On free-form requests written after the prompt and never used to tune it, taking the route below, it got 24 of 26 right, refused 2, and offered no payment or swap that was not asked for.

## What holds it

- **It only suggests.** `server/ask-route.ts` runs the rules again, refuses anything like an address, and takes only a typed intent with a beta token and a saved contact.
- **Our code writes the command** (`command-text.ts`). The model's payment or swap becomes plain text such as `send $0.5 of USDC to Mummy`, and the rules must read that back to exactly the same thing. The saved name must also be in the user's own words. Otherwise the answer is dropped.
- **The user says yes first** (`did-you-mean.tsx`). Only then does that plain command go through the same path as typed words: the allowance's sheet, or Send or Swap. Approval is unchanged.
- **It sees only the words typed**, a fixed prompt and the intent schemas: never the contacts, the balances or the wallet. Nothing is stored or logged but a fixed failure word.
- **The spend guard** (`@voxsol/db`, migrations 0015 and 0021) reserves before each call and settles to the tokens used, under the same Rs 10 a day and Rs 1,000 a month as voice. A call is about 2,450 tokens: about Rs 0.21 as the guard counts it, at the highest price Sarvam lists.

## Switching it on

`ASK_MODEL_ENABLED` exactly `1` in Vercel, production only, with `SARVAM_API_KEY`. Migration 0021 goes first. Then `pnpm smoke https://voxsol.app --ask-on`. Remove it, or set `AI_PAUSED=1`, to turn it off: the route answers 404 and Ask says what its rules said.

After any change to `server/ask-prompt.ts` or the model, score it again: `SARVAM_API_KEY` in the environment, then `pnpm exec vitest run --config vitest.live.config.ts live/ask-model.live.ts` (about 25 paid calls).
