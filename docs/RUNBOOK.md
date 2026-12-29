# Incident runbook

What to do when something goes wrong with VoxSol, in the order to do it. Written to be read at 3 am by one tired person. If you are not sure whether something is an incident, treat it as one: every step in the first fifteen minutes can be undone.

## What counts

Stop and use this page for any of these:

- money left a wallet or an AI allowance and the user did not approve it, or says they did not;
- what the app showed before approval was not what happened on chain;
- one user could see or touch another user's data;
- a key, a token or the database login may be known to someone else;
- the site, the domain, the code or a login to one of our accounts may have been changed by someone else;
- the Swig or Jupiter program on mainnet changed and the checks no longer hold;
- someone reports any of the above and it might be true.

A site that is merely down, with nobody's money or data at risk, is an outage: skip to "Just down".

## First, know this

**Write down the time you noticed.** Indian law gives six hours from that moment to report (step 5).

VoxSol cannot move or freeze anyone's money, and neither can anyone who breaks into our servers: no key that can move funds is on them. What a break-in **can** do is show a user a lie and ask for their fingerprint on it. So the fastest protection is to stop people using the app, not to look for the bug.

Three things keep working whatever we switch off: a user's own main wallet through Privy, a key they exported, and the limits on an AI allowance, which the blockchain enforces.

## The first fifteen minutes

Do them in this order. Stop when the danger is contained.

1. **Pause everything AI.** In Vercel, set `AI_PAUSED` to `1` for production and redeploy the current build. Claude's requests, voice and the language model stop, and the AI allowance can no longer pay one of Claude's requests; the wallet still works by hand. (An environment variable only takes effect on a new deployment, so do not skip the redeploy.)
2. **Cut every connected app at once**, if a Claude connection may be involved. In Supabase's SQL editor, as the owner: `select voxsol.revoke_all_oauth_grants();` It takes effect immediately and records itself in each user's audit log.
3. **If the site itself may be showing the wrong thing, roll it back.** In Vercel, open the last deployment you trust and choose Instant Rollback. If no build can be trusted, remove the domain from the project: a site that does not load cannot lie to anyone.
4. **Stop sign-ins**, if accounts may be at risk. In Privy's dashboard, empty the allowlist. People already signed in stay signed in for up to an hour.
5. **Change whatever may have leaked**, and only then look for how it leaked:

   | If this may be known                                          | Change it here                                                                                 | Then                                                                      |
   | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
   | The Helius, Jupiter or Sarvam key                             | That provider's dashboard: new key, delete the old one                                         | Set it in Vercel, redeploy                                                |
   | The database login                                            | Supabase: a new password for the app's role                                                    | Set `DATABASE_URL` in Vercel, redeploy                                    |
   | The jobs' secret                                              | Make a new random value                                                                        | Set `CRON_SECRET` in Vercel and in GitHub's secrets, redeploy             |
   | A login to Vercel, GitHub, Cloudflare, Privy, Supabase or npm | That account: sign out every session, new password, check its passkeys and its recent activity | Check for new deploy hooks, tokens, team members, DNS records and domains |

6. **Keep the evidence.** Before anything is cleaned up, save what Vercel's logs show (they are kept for an hour on our plan), screenshots of what you changed, transaction signatures, and the messages people sent. Do not delete a log, a deployment or a database row.

## The first hour

1. **Find out who is affected.** Every proposal, approval, signature and outcome is in the database's audit log, chained by hash, so a missing or altered entry shows. Every transaction is public on Solana: search the signature or the wallet address in an explorer.
2. **Tell the people affected, plainly, now.** Do not wait to understand it. Use the message below.
3. **Say the same thing to everyone else**, if more people could be affected: a banner on the site if it can be trusted, the same words by email if it cannot.
4. **Tell MLH** if funds were lost: solana-grant@majorleaguehacking.com.

### The message

> **English.** Something went wrong with VoxSol at [time] on [date]. [One sentence: what happened.] Your main wallet is still yours and we cannot move what is in it. To be safe: do not approve anything in VoxSol until we write again. If you turned on the AI allowance, open VoxSol and press "Stop the AI and bring my money home". We will tell you more by [time]. Questions: support@voxsol.app.

> **हिंदी।** [तारीख] को [समय] पर VoxSol में एक गड़बड़ी हुई। [एक वाक्य: क्या हुआ।] आपका मुख्य वॉलेट अब भी आपका ही है और उसमें रखा पैसा हम नहीं हिला सकते। सावधानी के लिए: जब तक हम दोबारा न लिखें, VoxSol में कुछ भी मंज़ूर न करें। अगर आपने AI allowance चालू किया है, तो VoxSol खोलें और "AI को रोकें और मेरा पैसा वापस लाएँ" दबाएँ। हम [समय] तक और जानकारी देंगे। सवाल हों तो support@voxsol.app पर लिखें।

Never ask anyone for their key, a code, a password or a screenshot of one, and say that you never will: people pretending to be us will.

## Within six hours: CERT-In

Report it if systems were broken into or changed, data leaked, accounts were taken over, the site was defaced or impersonated, or money moved without approval. **The six hours run from when you noticed, not from when you understood it.** Report what you know; send the rest later.

- Email **incident@cert-in.org.in**, or phone **1800-11-4949**. The form is on https://www.cert-in.org.in (Report an incident). Keep the acknowledgement and its number.
- Say: who you are and how to reach you; what happened and when you noticed; which systems (voxsol.app, hosted on Vercel in Mumbai, database on Supabase in Mumbai); what you can see (addresses, transaction signatures, logs); how many people it may affect; what you have done.
- Keep the logs from the period. The rules ask for 180 days, kept in India.

From 13 May 2027 India's data protection rules will also require telling the Data Protection Board and every affected person about a personal data breach, the Board in detail within 72 hours. Until then, telling the affected people is simply the right thing to do.

## Before switching back on

- The cause is written down, in a sentence someone else understands.
- There is a test that fails without the fix.
- Everything in step 5 that could have leaked has been changed.
- `pnpm smoke https://voxsol.app --voice-on --ask-on` passes (without a flag for what is still off), and so does `pnpm rehearse`, twice.
- Someone other than the person who wrote the fix has read it.

Then undo the first fifteen minutes in reverse order, and tell everyone you told.

Within a week, write what happened in `PROGRESS.md`: what broke, who it touched, what we changed. Publish the security part once every user is safe.

## The Swig or Jupiter program changed

Both are other people's programs and they are upgraded without notice. The daily check and the app notice on their own.

- **Swig changed:** the app already refuses to set up, pay or trade with an allowance until we look. Stopping the AI and bringing the money home keep working. Run the library's tests against the new build (`pnpm --filter @voxsol/allowance test:live`), read what changed, and only if everything passes update `swig-live.json` and the app's copy of it.
- **Jupiter changed:** swaps refuse themselves if the new layout is one the browser does not know. `pnpm rehearse` asks Jupiter for real orders and checks them: if the same swap fails twice there, set `AI_PAUSED` and take swaps down until the parser has been read again.

## Just down

GitHub checks the live site every six hours ("Live site", `.github/workflows/live-site.yml`) and emails the owner when it fails twice, ten minutes apart. The runs of "Sanctions list refresh" (every six hours) and "Daily jobs" fail when the database is down or a job raised an alert. When you switch voice or the model behind Ask off, take its flag out of that file, or it will fail.

1. Check https://www.vercel-status.com, https://status.supabase.com, https://status.privy.io and https://status.helius.dev.
2. `pnpm smoke https://voxsol.app --voice-on --ask-on` says which part is failing.
3. If it started with a deployment, roll back.
4. If Supabase paused the project (the free plan does after a week without use), resume it in its dashboard.
5. Say so in one line wherever people are asking. Money is safe while we are down.
