# What could go wrong, and what stops it

For the person reviewing VoxSol, and for anyone deciding whether to trust it. It says who could try to hurt a user, what stops them, where in the code that lives, and what we already know is not good enough. Written 11 December 2026 and brought up to date on 25 December, with voice, the language model and the AI allowance all on.

Found a hole? [SECURITY.md](../SECURITY.md) says how to tell us privately. If you are here to review, start at [What to try to break](#what-to-try-to-break).

## VoxSol in one page

A Solana wallet in the browser. You sign in with Google, Privy makes you a wallet, and you can hold, send and swap SOL, USDC and USDT. You can say or type what you want, set money aside for an AI to spend within limits, and (for the owner's accounts only, today) let Claude read your account and ask you to approve a payment. Before anything is signed, the browser works out for itself what the transaction will do, says so in your language, and asks for your passkey.

```mermaid
flowchart LR
  subgraph yours [Your device]
    page[VoxSol's page]
    privy[Privy's frame]
  end
  server[VoxSol's server, Mumbai] --- db[(Postgres)]
  server --> jup[Jupiter's API]
  server --> helius[Helius]
  server --> sarvam[Sarvam: speech, and words the rules cannot read]
  claude[Claude] -. reads and asks, owner only .-> server
  page -- asks for a transaction --> server
  page -- checks it for itself --> rpc[The browser's own Solana node]
  page -- passkey --> privy
  rpc --> chain[(Solana)]
  jup --> chain
```

One idea holds it up: **our own server is not trusted.** It proposes; the browser checks; you approve. If the server, its database or anyone it asks is hacked or wrong, the worst should be that VoxSol stops working or says something untrue, not that money moves.

## What there is to take

| What                                                           | Where it lives                                                                                                                                                      | If it is stolen                                                                                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The key to your wallet                                         | With Privy: split in two, joined only inside a secure enclave, after your sign-in and your passkey or authenticator code. Privy remembers that code for two minutes | Everything in the wallet                                                                                                                                                         |
| The key to an AI allowance (on since 14 Dec 2026, invite-only) | In your browser, made so that it cannot be copied out                                                                                                               | Up to the limits the blockchain enforces, until you press Stop                                                                                                                   |
| Our own keys: Helius, Jupiter, Sarvam, the database, the jobs  | Vercel                                                                                                                                                              | Our data and our bills. No key on our servers can move anyone's money, and the Privy secret that could help is deliberately not there                                            |
| What we know about people                                      | Postgres, in Mumbai                                                                                                                                                 | Privy ID, wallet address, contacts' names and addresses, what was sent and swapped, an audit log. Never a name, email, photo, recording, spoken or typed words, or sign-in token |

## Who could try, and what stops them

### Somebody inside our server

They broke in, or stole its logins, or a data source it asks is lying. **What stops them taking money:**

- The browser decodes every transaction, allows only a short list of instructions, simulates it on its own Solana node, and compares the result with an approval built from what _you_ typed and from contacts _you_ signed (`packages/solana`, `features/send/approval.ts`, `features/swap/approval.ts`).
- After the passkey, it checks that what came back is byte for byte what it checked, with your signature and nothing else added.
- It holds a swap to SOL's price from Pyth, read from the chain, so a bad quote is refused (`features/swap/rate-bound.ts`).
- A contact is a message your wallet signed. The server cannot add one, change one or bring one back (`packages/solana/src/message`).

**What they can still do:** stop VoxSol working; show a wrong balance, price or history; hide that an address is sanctioned; keep up to about 1% of a SOL swap (0.3% between stablecoins) on top of the fee the sheet shows. On a device that has never seen your address book, they can show you an old copy of it, with a contact you since removed.

### Somebody inside our page

They got a Vercel, GitHub, npm, DNS or Privy login, or poisoned a package. **This is the biggest risk we have, and nothing in this code can remove it:** a hacked page can skip every check above, and ask for your passkey on anything. Within the two minutes Privy remembers it, it may not need to ask.

What makes it harder: the page's content policy runs only scripts we shipped, with a fresh nonce on every load; no analytics and no ads, and the only script from elsewhere is Cloudflare's CAPTCHA, at sign-in; every dependency pinned and audited on each push; a build goes live only after both test jobs pass; the domain's DNS is signed. What makes it smaller: invite-only, small balances, 10,000 rupees at most per transaction (a limit in our code, so it does not bind a hacked page).

### Somebody inside the browser's Solana node

The browser trusts one provider (PublicNode) for what is on the chain. A lying node could fake a simulation. It could not make a transaction, so it would need our server's help, and even then the bytes you sign are checked without it: who is paid, how much leaves, and the least that must arrive. There is no second provider to compare with yet.

### Somebody who sends you things

Anyone can send tokens or a few lamports to any address. Spam is hidden. You can pay only a contact you signed, and a contact's address is one you pasted, never one picked from your history, where look-alikes are planted. Lamports sent to a token address you have not opened used to block your swaps and sends; since 11 December they do not (`packages/solana/test/unopened.test.ts`).

### Claude, or a web page talking to Claude

On for the owner's accounts only (the known hole below says why). Claude can read balances, contacts' names and your latest payments, with every address shortened. If you let it, it can also _ask_ you to approve a swap, or a payment to a saved contact: a typed amount that waits ten minutes, three at a time and ten in an hour. Opening one fills in the form and nothing more; from there it is the same check, the same sheet and the same passkey as a payment of your own. Claude can pause its own asking, and only you can undo that. It cannot move money, loosen a limit or see a full address.

**Known hole:** somebody could send you a link that, if you follow it and tap Allow, connects _their_ Claude to _your_ account, to read it and to put asks in front of you. Only Claude's side can refuse that. Until a test with two accounts shows that it does, the connection stays off for everyone but the owner (`features/mcp/README.md`).

### The AI allowance (on since 14 Dec 2026, invite-only)

An allowance is a Swig account that belongs to your wallet and holds the money the AI may use. Its key lives on your device, made so that it cannot be copied out, with a little SOL beside it for network fees. The key has two permissions, and Solana enforces both: pay one of up to three contacts you signed, and swap through Jupiter, each up to a daily limit. Your main wallet stays the only owner: only its passkey can set an allowance up, stop the AI or bring the money home (`packages/allowance`).

**What stops a stolen device key:** the limits on chain. Even with the key, nobody can pay anyone but those contacts, spend past the limits, add a permission or touch your main wallet (`packages/allowance/test`, on the real Swig program).

**What stops a bad payment from the app itself:** in the beta the key signs only after your tap. Before it signs, the browser reads the allowance afresh, checks the transaction and its simulation like any other, and signs only the sheet you saw; a journal and a lock in the browser stop the same payment being sent twice (`features/allowance/gate`, `features/allowance/spend`).

**An ask from Claude is paid at most once.** The browser writes the payment to its journal, then the server stores the signature on the ask, and only then is it sent. A node that gives no clear answer is never taken as a refusal: the payment is followed, and the sheet says "We cannot tell yet". Only the server frees an ask again, when the signature failed, or ten minutes on with nothing on the chain; it marks an ask paid only after reading the finished transaction itself (`features/allowance/gate/submit.ts`, `features/allowance/server`, `packages/db/src/agent-requests/claim.ts`).

**Getting out.** "Stop the AI and bring my money home" removes the AI's permissions and moves the money to your wallet in one go; each half can be done alone. Your passkey approves it, and it keeps working even when Swig's build has changed, when our server is down, and when the browser's own notes about past payments are damaged. If voxsol.app is down or not trusted, a separate static page does the same with a wallet holding your exported key (`apps/emergency`). After a Stop, the device key sends its own fee money to your wallet without asking again: the Stop's passkey is the consent. That transaction may be one transfer of the key's own SOL to your wallet and nothing else, checked before signing and simulated. The key is deleted only after that, when a scan taken fresh shows no permission may still use it and a balance read after the transfer shows it empty. A setup that stopped halfway leaves fee money behind too: it goes home the same way, but only on your tap, and only once every allowance of yours is empty, holds no permission, and nothing is unfinished (`features/allowance/gate/sweep*.ts`, `features/allowance/exit/float-home.ts`, `features/allowance/exit/device-guard.ts`).

**Accounts you did not make.** Anyone can create a Swig account that belongs to your wallet and send it dust. Setup decides what it started from its own record, never from the chain alone, so such an account cannot block it or receive your money; the exit screen heads it "This phone did not set up this account."

### Somebody's voice, or words you did not mean

Words never approve anything. They fill in a form, and the sentence you hear is written by code from the simulation (`packages/spoken-preview`). Three things may read them:

- **Speech** goes to Sarvam AI, a service in India, to be written out. Our server keeps neither the sound nor the words. The page shows what was heard before anything else happens (`features/voice`).
- **Rules** read the words first, in your browser. They refuse anything that looks like an address, and can only name a contact you saved (`packages/commands`).
- **A language model** (also Sarvam's) reads them only when the rules understand nothing. It sees the words and nothing about you. Its answer has to be a typed intent; our code turns a payment or a swap back into a plain command, and drops it unless the rules read that command to exactly the same thing and the name is in your own words. Then you are asked "Did you mean this?", and nothing happens without a yes (`features/ask`).

A name the rules know only by its sound ("मम्मी" for a contact saved as Mummy) is asked about in the same way.

**What can still go wrong** is a word heard wrong. Of 523 recordings made with synthetic voices, 495 were read as meant, 24 were refused, and 4 as dollars or USDT where USDC was said, worth the same; none went to another person or carried another amount. Real people on real streets will be heard less well. So the check shows the exact amount, and the full address one tap away, before your passkey.

### Somebody with your phone, or your Google account

Either one is not enough: signing needs your passkey or your authenticator code. The other danger is losing both yourself, because Privy cannot let you back in. So the app asks you to set up a second sign-in and a second factor, and lets you export your key.

Your sign-in alone (Google, an email code or a passkey) can ask for your VoxSol account to be deleted: the server never sees the word you type or your passkey. That is accepted on purpose. No money moves, the account waits seven days with a line across the top of every page, and keeping it is one tap. What is deleted is VoxSol's record of you; your wallet and your money stay where they are.

### Another VoxSol user

Every route takes _who you are_ from a checked Privy token, never from the request, and every query is limited to that user. The database allows only the app's own login. It does **not** limit that login to one user's rows, so a mistake in a query would not be caught there.

### Jupiter and Swig

Other people's programs, upgraded without notice.

- **Jupiter:** its API is not trusted. Its program is bounded by the simulation and by its own on-chain minimum, and the browser refuses a route whose layout it does not know.
- **Swig** (which holds an AI allowance's limits): the app pins the exact build our tests ran against and refuses to set up, pay or trade on any other. Stopping the AI and bringing the money home keep working. Swig last changed its program on 26 December and has not published the source. We compared the two binaries, found one change in code our transactions do not reach, and ran every test against the new build before moving the pin. Nobody has independently verified that build.

### Us

We can change the code, read the database and switch things off. We cannot move or freeze anyone's money. The audit log is chained, so a changed entry shows, but we could rewrite a whole chain: nothing outside holds a copy.

## What to try to break

Each of these should be true. If you can make one false, that is the report we want.

| #   | Should always be true                                                                                                                       | Where                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | What your wallet signs does what the sheet said and nothing else, whatever our server, Jupiter's API or the simulation says                 | `packages/solana/src/verify`, `src/check`, `src/observe`                                           |
| 2   | Nothing is signed without your own tap, and the bytes signed are the bytes that were checked                                                | `apps/web/src/features/signing`, `features/approval`                                               |
| 3   | The server cannot add, change, swap or bring back a contact on a device that has seen your address book                                     | `features/contacts`, `packages/solana/src/message`                                                 |
| 4   | One user cannot read or change anything of another's                                                                                        | `apps/web/src/server`, `packages/db`                                                               |
| 5   | No second transaction is signed while one this browser signed might still land, and of two tabs that sign at the same moment only one posts | `features/send/send-follow-view.ts`, `features/swap/README.md`                                     |
| 6   | Claude can read nothing its user could not, start nothing without their approval, and loosen nothing                                        | `features/mcp`                                                                                     |
| 7   | No paid call is made before its cost is reserved, so nobody can run up our bills                                                            | `packages/db/src/spend`, `features/voice/server`                                                   |
| 8   | An allowance's device key, even stolen, cannot spend past its limits, add a role or touch the main wallet                                   | `packages/allowance/test` (on the real Swig program)                                               |
| 9   | A main wallet signature that sets up, stops or empties an allowance does exactly that                                                       | `packages/allowance/src/check/root-*.ts`                                                           |
| 10  | Nothing a model or a stranger wrote is shown or spoken as if VoxSol vouched for it                                                          | `packages/spoken-preview`, `packages/intents/src/contact-name.ts`                                  |
| 11  | An allowance's device key signs only after your tap and only what was checked; after a Stop it can send only its own SOL, to your wallet    | `features/allowance/gate`, `features/allowance/spend`, `features/allowance/exit`                   |
| 12  | An ask from Claude is paid at most once, whatever a node or the network does                                                                | `features/allowance/gate/submit.ts`, `features/allowance/server`, `packages/db/src/agent-requests` |
| 13  | What a language model read, or a name known only by its sound, does nothing until you say yes, and then only what the rules read            | `features/ask`, `packages/commands/src/names`                                                      |

Numbers 1, 8, 9, 11 and 12 are where money is. If you have one hour, spend it on 1; if you have a day, add 8 and 11.

## What we already know is not good enough

Please don't spend your time finding these. Do tell us if one is worse than we think.

1. **A hacked page** (above).
2. **One Solana node** in the browser. If it is down, nothing can be signed; if it lies, only the instruction checks stand.
3. **What other programs do inside a transaction.** The check sees the top-level instructions and what happens to your accounts. It trusts Jupiter's programs about what they call in between, and does not watch stake accounts or other things your wallet may control.
4. **A swap's output from the allowance** can, on chain, go anywhere: Swig checks what leaves, not where it lands. The browser checks it; a stolen device key would not. The limits are the bound.
5. **Any script on our page can use the device key.** "Cannot be copied out" is not "cannot be used".
6. **Upgrades between checking and landing.** The pin on Swig's build is read before you tap, not enforced when the transaction runs.
7. **No backups** of the database (free plan), **no alert** that wakes anybody, and an hour of Vercel logs.
8. **Request limits are per server instance,** so a busy site allows more than it says.
9. **Sanctions screening** covers the United States' OFAC list and nothing else.
10. **Privy runs in its development mode** (150 users), and somebody locked out of Privy stays locked out.
11. **Allowance edges we accepted.** A payment whose block carries no time is never marked paid, and its ask stays taken until it is cleared after 30 days. The daily job checks at most three open asks per person, so one person's asks that can never be proven hold back their own later ones. In a long outage of our Solana provider the daily job can run past its time; account deletion runs first in it, so that is not the part cut off.
12. **Only one allowance has held real money**: the owner's, on 14 and 15 December, a few dollars. Setup, a payment, a swap, Stop, Move home and the fee money's way back all did on mainnet what the app had said. Everything since has run on Swig's real program and on a copy of mainnet.
13. **No person has reviewed any of it.** Every review so far was by AI: two Claude security reviews of each piece as it was built, and on 14 Dec 2026 a Codex review that traced every check but did not search for ways around them ([reviews/2026-12-14-codex](reviews/2026-12-14-codex/README.md)). The fixes since 15 December, some of them in the exits, the fee money, the AI's swaps and voice, had tests and no second reader at all. If you are a person reading this, you are the first.

## Running it

```bash
corepack enable && pnpm install
pnpm test                                      # everything, no network, no keys
pnpm --filter @voxsol/allowance test:live      # the allowance tests against Swig's program on mainnet now
pnpm smoke https://voxsol.app --voice-on --ask-on   # the live site's headers and routes; reads only
pnpm rehearse                                  # with read-only HELIUS_API_KEY and JUPITER_API_KEY set: sends, swaps
                                               # and the whole allowance on a copy of mainnet; signs nothing
```

The live site is invite-only. Ask for an invite and use a throwaway wallet with a few dollars in it: it is mainnet, and the money is real.
