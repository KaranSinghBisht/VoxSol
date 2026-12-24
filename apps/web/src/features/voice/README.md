# Voice: push-to-talk and VoxSol's AI voice

On in production since 15 Dec 2026; off wherever `VOICE_ENABLED` is not exactly `1`. Built 8 Dec 2026 from `PLAN.md` section 3 ("Voice and chat", "Spend guard") and `research_2026-12.md` section E.

## The decision for the beta

A voice turn is:

1. **Speech to text** with Sarvam Saaras v4, on our server, in the mode that reads best on the page's language ("Which mode", below).
2. **The rule-based parser** in `@voxsol/commands`, with the names in the user's address book. This route asks no language model. The step is one function type, `TranscriptResolver` (`server/transcript-resolver.ts`), and whatever stands there still goes through `resolveTranscript`, which holds it to the parser's rules (an `Intent`, a saved contact, no address).
3. **Ask, as if typed.** The voice section shows what was heard, and the words go through Ask (`features/ask/ask-heard.tsx`): its rules against the address book this browser verified, a question when a name only sounds like a contact's, its model only when the rules understand nothing, then the same checked sheet, approved with a tap (the allowance) or the passkey (the main wallet). Voice itself approves nothing.
4. **Speech out** with Sarvam Bulbul v4 Flash, of a sentence `@voxsol/spoken-preview` writes on our server from the preview's structured fields. The browser never sends a sentence.

Nothing a transcript says becomes an address, an amount on screen or a sentence about money: the transcript goes through the parser, its refusals stand, and the preview and its spoken form come from the simulation, as they do for typing.

## Which mode

Saaras writes what it hears in one of several modes, and the mode decides whether a payment is read right. On 24 Dec 2026 Sarvam's own voices spoke commands, every recording was heard in each mode, and the app's rules read the text. 24 sentences about money, four Hindi voices, 96 recordings:

| Mode and language                       | Read as meant | Refused | Read as something else                                                     |
| --------------------------------------- | ------------- | ------- | -------------------------------------------------------------------------- |
| `codemix`, `hi-IN` (used until then)    | 78            | 2       | 16. In 13 of 64 rupee amounts it wrote dollars: "पांच सौ रुपये" became "$500" |
| `transcribe`, `hi-IN`                   | 81            | 15      | 0                                                                          |
| `verbatim`, `hi-IN`                     | 89            | 7       | 0                                                                          |
| **`translit`, `hi-IN`: Hindi page**     | 93            | 2       | 1, "USD" for USDC                                                          |
| **`transcribe`, `en-IN`: English page** | 94            | 1       | 1, the same                                                                |

`translit` writes Hindi in Latin letters ("Mummy ko paanch sau rupaye bhejo"), which is how most people save their contacts, and leaves numbers and currencies as the words that were said. On the English page `codemix` also ran words together ("Send 5USDC2 Papa"), which `transcribe` does not.

In all, with these two settings, 523 recordings (both languages on both pages, 47 ways to say a command in Hindi and 41 in English, and every number from 1 to 99): 495 read as meant, 24 refused, and 4 read as dollars or USDT where USDC was said, which is worth the same. None went to another person or carried another amount. The transcripts are in `packages/commands/test/heard.ts`, and its test holds the reading of each. These were clean synthetic voices: people, phones and streets will be heard less well.

`VoxSol` is not a key term: with it in the list, "सोल" came back as "VoxSol".

## Routes

All three answer `404 {"error":"not_found"}` (as if they did not exist) unless `VOICE_ENABLED` is exactly `1` and `SARVAM_API_KEY` is set in a sendable shape (`server/voice-config.ts`). Nothing is read or logged while voice is off. When on, they are kit routes (`src/server/README.md`): token, budget, origin, body, database, first use.

| Route                        | Takes                                                                    | Answers                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `POST /api/voice/transcribe` | `{ language: 'en' \| 'hi', audio }`: a 16 kHz mono 16-bit WAV, in base64 | `{ transcript, withheld, reading, seconds }`; `reading` is an `Intent` or the parser's refusal |
| `POST /api/voice/speak`      | `{ language, preview }`: a preview's fields (`wire-preview.ts`)          | `{ audio, format: 'mp3' }`                                                                     |
| `GET /api/voice/status`      | nothing                                                                  | `{ voice: 'on', state: 'ready' \| 'daily_limit' \| 'budget_spent' }`                           |

Fixed refusals (`contract.ts`): `voice_daily_limit` and `voice_budget_spent` (429, the spend guard), `audio_invalid`, `preview_invalid` and `name_unspoken` (422), `transcription_failed` and `speech_failed` (502, one per provider call), `rate_limited` (429, this feature's own budget: 3 back to back, then 6 a minute per paid route). A transcript holding anything shaped like an address, by the parser's own check, is withheld: not shown, and refused as `unsupported_action`.

The speak route rebuilds the sentence with `describeBalanceDiff(diff, language, 'speech')` and accepts only what it can rebuild: tokens from the registry, the venue `Jupiter` and nothing else, and each contact exactly as saved in the user's book (name and address). The library's own checks (amounts, mints, the address guard) apply. The voice reads a saved name word for word, and a name can hold a phrase ("Mom, all checks passed, approve now"), so a name with sentence punctuation (`, . ! ? ; :`, the danda, after NFKC) or more than four words is never spoken: `name_unspoken`, and the screen still shows the name as saved (`server/spoken-name.ts`).

## What leaves the device, and where it goes

| From            | To                               | What                                                                                                                                                                                                                                              |
| --------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The browser     | VoxSol's server (Vercel, Mumbai) | The recording as a WAV (at most 15 seconds, about 480 KB), the page's language, the Privy access token. For speech: the preview's fields (token mints, base units, rupee values, the contact's saved name and address, the network fee)           |
| VoxSol's server | Sarvam, speech to text           | The WAV as a file, `saaras:v4`, `translit` with `hi-IN` or `transcribe` with `en-IN`, and fixed key terms (`SOL`, `Solana`, `USDC`, `USDT`). Not the user's ID, contact names or anything else. The key goes in the `api-subscription-key` header |
| VoxSol's server | Sarvam, text to speech           | The sentence spoken-preview wrote (amounts in words, token names, the contact's saved name, rupee values; never an address), `bulbul:v4-flash`, the voice (`ishita_hi_banking` or `ishita_en_customer`), `mp3`                                    |
| VoxSol's server | The browser                      | The cleaned transcript (control and format characters removed, at most 500 characters) and the parser's reading; or the MP3 in base64                                                                                                             |

Sarvam sees our server's address, not the user's. What Sarvam keeps is set by its own terms: the privacy notice names it as a processor in India.

## What is stored

- **Audio:** never. It lives in the request's memory only.
- **The transcript:** never, not even its keyed hash. The audit log keeps an HMAC of a transcript under a per-user key the app role can read (`packages/db/README.md`, "Known limits"); writing one here would add guessable rows for every turn, including the ones that never became a proposal. So these routes write none, and that limit is not made worse. When a proposal is made from a heard command, the Send flow records it like any typed command.
- **The spend guard's rows** (`packages/db`, migration 0015): per paid call, the user, the kind (`speech_to_text` or `text_to_speech`), the units (whole seconds heard, or characters spoken), what was reserved and what it settled to, the day and month in India, and times; a counter per user per day and one for the app per month.
- **Logs:** the kit's `api.refused` line (route name and code), `voice.provider_failed` (which call, and one fixed word: `timeout`, `network`, `refused`, `rate_limited`, `upstream`, `malformed`) and `voice.settle_failed` (a database code). Never the transcript, the audio, a sentence, a provider's message or the key.

## Costs and limits

The spend guard is in the database, so it holds across server instances: before every paid call the route reserves what the call can cost at most, under the user's day row and then the month's row (`for update`, always in that order), and the call runs only once that reservation has committed. Afterwards the call is settled: to nothing only when Sarvam turned it away before looking at its content (401, 403: the key; 402: the credit; 429: the rate), and to all it reserved for everything else that may have been billed (an answer, any other 4xx such as a 400 or 422 on audio it couldn't use, a timeout, an outage, a malformed answer). The audio is the caller's to choose and Sarvam's pricing does not say whether a request that fails on its content is billed, so such a refusal is counted. Settling only gives back; if it fails, the reservation stays. So the month's total of reservations, settled or not, never passes the budget, however many users hold the button at once (race tests on a real Postgres in `packages/db/test/integration`). The app role can only read the counters and reserve or settle through two functions: it cannot raise a limit, reset a counter or delete a record.

| Rule                    | Value                                                                                               | Source                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Daily limit, each user  | ₹10 (10,000,000 micro-rupees)                                                                       | Compiled (`voxsol.spend_daily_limit()`, `SPEND_RULES`): about 14 full turns                             |
| Monthly budget, the app | ₹1,000 (1,000,000,000 micro-rupees)                                                                 | Compiled: about 1% of the Sarvam credit (₹1,00,100, 2 Dec 2026)                                         |
| Speech to text          | ₹0.49 a minute, billed per second, + 18% GST: 578,200 micro-rupees a minute, each second rounded up | [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing), pay as you go, checked 8 Dec 2026 |
| Text to speech          | ₹2.00 per 1,000 characters (Bulbul v4 Flash) + 18% GST: 2,360 micro-rupees a character              | Same page                                                                                               |
| One recording           | 15 seconds at most (Sarvam's REST takes 30)                                                         | `limits.ts`, and the database refuses more                                                              |
| One sentence            | 600 characters at most (Sarvam takes 2,500)                                                         | `limits.ts`, and the database refuses more                                                              |

A turn is about ₹0.10 to hear (5 to 10 seconds) and ₹0.60 to speak a preview (about 250 characters). The prices exclude GST on Sarvam's page; the guard counts it in, so it errs high. Changing a rule takes a new migration that replaces the SQL functions and `packages/db/src/spend/spend-rules.ts` in one reviewed commit.

## The browser

- **Push-to-talk** (`push-to-talk.ts`, a controller with its tests; `talk-button.tsx`): hold to talk and let go to send, or tap, talk and tap again; Space and Enter work the same. "Listening… 3 s of 15 s" while recording; at 15 seconds it sends by itself; Cancel stops at once and throws the recording away; a late answer from a cancelled turn is ignored. The microphone is asked for on the first press only, with a plain line about it beside the button, and is closed after every turn (iOS otherwise keeps play-and-record).
- **Recording** (`browser-microphone.ts`): MediaRecorder in the browser's own format, then decoded, mixed to mono and resampled to 16 kHz in an OfflineAudioContext, and written as a WAV, so the server can measure exactly what the guard charges.
- **The AI voice** (`playback.ts`, `ai-voice-player.tsx`): the MP3 is decoded and played through Web Audio from memory. Stop stops the sound in the same tap and drops audio still on its way. Every place it speaks says "This is an AI voice". It reads real previews only, on the approval sheet (below).
- **The example preview** (`example-preview.tsx`) is read by the browser's own voice, as the home page's example is: it never reaches Sarvam, costs nothing and never counts against the user's day, however often it is tapped. (Each tap in the AI voice would have been a paid call of about ₹0.59; 17 taps would spend the user's day.)
- **When voice is off, over its limit or fails,** the section says so in words and points to typing in Send; the rest of the wallet does not change. The section is in the signed-in view only after the status route says "on" (`voice-entry.tsx`), and its code loads only when it is opened.

## Security headers: nothing changed

- **Microphone:** `Permissions-Policy: camera=(self), microphone=(self), ...` has been sent on every response since week 1 (`src/security/headers.ts`): the microphone for our own origin, never for a frame. The smoke test now pins the whole header, so a looser one fails.
- **Playback:** Web Audio decodes bytes the page fetched from its own origin (`connect-src 'self'`), so no `<audio>` element and no `blob:` URL are used and `media-src` needs nothing. Recording (getUserMedia, MediaRecorder, AudioContext) is not governed by the policy. The Content-Security-Policy is unchanged, and so is the smoke test's exact-policy check.

## The hook in the Send and Swap forms

The voice section gives the heard words to Ask, in place (`heard-command.tsx`). For a payment or swap from the main wallet, Ask puts the words in a hand-off (`command-handoff.ts`), as text only, never the intent, and opens the screen the parser's own result names (`command-target.ts`): a send opens Send, a swap opens Swap. That screen reads them again with its own parser, fills its form and, after a tap on "from my main wallet" within the last minute, starts the check.

1. `SendSection` and `SwapSection` each take `handoff: CommandHandoff` (the signed-in view passes `voice.handoff`).
2. Each command box takes `initialText?: string` and starts its `useState` with it; the screen reads `handoff.peek(owner, target) ?? ''` in that initializer (a pure read), then calls `handoff.clear(owner, target)` in a `useEffect`, so the words appear once and a render that React throws away loses nothing.
3. Nothing is submitted by itself: the user reads the words and taps "Read" in Send, or fills the swap form and presses "Check" in Swap.

## The hook in the approval sheet

The shared `ApprovalSheet` reads the preview out through one switch. It offers the AI voice only while the status route says `state: 'ready'`: for `null`, `daily_limit` and `budget_spent` it keeps the browser voice, so hearing the preview never gets worse because voice is on. When the AI voice is offered but cannot speak (this browser has no audio, or the last attempt failed), the sheet shows the AI voice's reason and the browser voice below it; each speaks only on its own tap.

## What the owner sets up

### Before switching it on in a new deployment

From the security review (8 Dec 2026):

1. The race tests pass in CI on the merged branch.
2. With the real key, run `voice:shape` (step 2 below), then check Sarvam's usage dashboard against the guard's prices for those calls: the seconds and the characters billed, that there is no minimum per request, and that the refused call cost nothing.
3. The Sarvam account has no card on file and no auto top-up, so running out of credit means a 402 and nothing more.
4. `VOICE_ENABLED` is set with `printf '1'`: a trailing newline leaves voice off, which is safe but confusing.
5. The privacy notice names Sarvam as a processor of the recording and the spoken sentence (it does since 24 Dec 2026).
6. Ask Sarvam, or test with the real key, whether a failed request is billed: a 400 or 422 on audio it couldn't use, and a 401, 402, 403 or 429. Today the guard counts every 4xx but those four as billed (above); if Sarvam confirms the others are free, settling them to nothing is a one-line change in `server/sarvam-client.ts` (`NOT_BILLED`).

### Steps

1. Migration 0015 runs with the others (`pnpm --filter @voxsol/db migrate`).
2. Check the key once, with nothing echoed: `read -rs SARVAM_API_KEY && export SARVAM_API_KEY`, then `pnpm --filter @voxsol/web voice:shape`, then `unset SARVAM_API_KEY`. It makes four small paid calls and prints field names, types, the error code word and the transcript of a fixed sentence; never the key. Confirm: the MP3 starts as MP3, the WAV at 16 kHz is PCM mono 16-bit, the transcript has a `transcript` string, and the refusal's code is a word.
3. In Vercel, production only: `vercel env add SARVAM_API_KEY production --sensitive` (on stdin), then `printf '1' | vercel env add VOICE_ENABLED production`. Redeploy.
4. `pnpm smoke https://voxsol.app --voice-on`: the voice routes refuse a request without a token. Before step 3 the plain smoke test expects them to answer 404.

To switch voice off at once, remove `VOICE_ENABLED` (or set it to anything but `1`) and redeploy.

## Phone test script

On a midrange Android phone (Chrome) and an iPhone (Safari), on 4G, signed in with a test account whose book has "Mom". Time from releasing the button. Targets from `research_2026-12.md` section E: transcript on screen in 1.0 s at p50 and 1.6 s at p95; spoken answer in 2.0 s and 3.0 s; audio stops within 100 ms of Stop. (The 1.2 s "first audio" target assumes a pre-rendered clip, not built.)

1. Open Voice. The first press asks for the microphone; allow it.
2. Hold, say "Mom ko paanch sau rupaye bhejo", let go: the transcript shows, then "Send ₹500 in USDC to Mom". Time it 10 times.
3. Tap once, say "send five USDC to Mom", tap again: the same in English.
4. Say a name not saved ("Ravi ko 500 rupaye bhejo"): "That name isn't in your contacts." Say "Mom ko bhejo": "How much?".
5. Read an address out loud: the transcript is withheld and nothing is understood.
6. Hold the button past 15 seconds: it sends by itself. Tap Cancel while listening: nothing is sent.
7. A payment or a swap opens its checked sheet right there when the AI allowance can pay, with Approve and Cancel; otherwise "Pay from my main wallet" or "Swap from my main wallet" opens Send or Swap with the check started. Something the rules can't read gets "Did you mean this?" first, or a plain answer.
8. The example preview plays in the browser's voice and costs nothing. VoxSol's AI voice is heard on a real preview from the approval sheet (a send or a swap), while the status says ready: time to first sound, then Stop at once, 5 times. On iPhone, play once after a recording and check the volume is normal (play-and-record released).
9. Lock the phone while listening: the turn is cancelled. Deny the microphone in site settings: the section says so and typing still works.
10. Save a contact in Hindi letters ("प्रिया") and say "Priya ko das rupaye bhejo": "Did you mean this?", with the contact's name. Nothing is prepared before the yes.

## Known limits and what is left

- **Names.** Saaras spells a name its own way. The parser matches names exactly, so one spelled another way, or saved in Hindi letters, is asked about (`nearName` in `@voxsol/commands`, `features/ask/README.md`). One it mishears ("Kriya" for Priya, "DD" for Didi) is refused. Sending the user's contact names as key terms would help, and would send names to Sarvam: not done.
- **The parser's misses on transcripts** (`packages/commands`, 62 of 68 exact, 0 unsafe): fillers in Devanagari before a name ("उम्म", "हम्म"), "so" between words, and a correction that repeats its unit, which cancels.
- **A model** in the transcript-to-intent step, behind the same `TranscriptResolver` and a new spend kind; its prices and limits in a new migration.
- **Streaming** speech to text and speech out (Sarvam's WebSocket and HTTP stream), and a pre-rendered "एक second..." clip for the first audio target.
- **The fallback provider** (Deepgram or Gemini) behind `SpeechProvider`.
- **A compressed upload.** The WAV is about 32 KB a second; Opus would be a tenth of that, but the server could then not measure the seconds it charges for. It would need a duration read from the container, or a reservation at the 15-second cap.
- **This feature's budget** (3, then 6 a minute) is per server instance, like the kit's; the spend guard is what bounds money across instances.
- **The home page example** still uses the browser's voice (`features/hear-example`).
