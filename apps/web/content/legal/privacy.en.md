# VoxSol Privacy Notice

Last updated: 14 December 2026

This notice explains what personal data VoxSol collects, why, who sees it, and your rights. It follows India's Digital Personal Data Protection Act, 2023 ("DPDP Act").

**Who is responsible:** Karan Singh Bisht, an individual, Bhopal, Madhya Pradesh, India. Contact and grievances: support@voxsol.app.

## 1. What we collect

| Data                                                          | Why                                                         |
| ------------------------------------------------------------- | ----------------------------------------------------------- |
| Google profile (name, email, profile picture) from sign-in    | Create and secure your account                              |
| Wallet address and on-chain activity (public)                 | Show your portfolio, build and check transactions           |
| Your saved contacts (names, addresses, your signature)        | Let you send to people you trust                            |
| Voice audio, when you use push-to-talk                        | Turn speech into text                                       |
| Transcripts and chat text                                     | Understand your request, and safety review                  |
| Intents, transaction previews, simulation results, signatures | Show approvals and keep an audit log                        |
| Device, browser, IP address and server logs                   | Run, secure and debug the Service, and meet legal log rules |
| Error reports                                                 | Fix bugs                                                    |
| Your age and country confirmation, and invite code            | Check you may use the beta                                  |
| Connected apps you approve                                    | Let them work, and let you revoke them                      |
| Payments and swaps a connected app asks you to approve        | Show them to you, so you can check or decline them          |

We do not collect your wallet key. We do not use your voice to identify you, and we do not use voice to approve anything.

## 2. Why we use it, and your consent

We use your data to run the wallet, build and preview transactions, run the assistant, keep VoxSol safe (including sanctions screening), fix problems, and meet the law. By signing in and using the features, you consent to this use. You can withdraw consent at any time (section 7). Some features stop working if you do.

We do not sell your data. We do not use it for advertising.

## 3. Who we share it with

These services process data for us. The Service needs them to work.

| Service                       | What it does                                                                        | Where                                               |
| ----------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------- |
| Privy                         | Wallet and login                                                                    | USA                                                 |
| Google                        | Sign-in                                                                             | USA                                                 |
| Sarvam AI                     | Speech to text, and voice                                                           | India                                               |
| Amazon Web Services (Bedrock) | Runs the Claude AI model                                                            | Mumbai where the model is available, otherwise USA  |
| Helius                        | Solana data and transaction sending                                                 | USA                                                 |
| PublicNode                    | Your browser reads Solana through it, to check every transaction before you approve | Global                                              |
| Jupiter                       | Swap quotes and routing                                                             | Global service                                      |
| Supabase                      | Database                                                                            | India (Mumbai)                                      |
| Vercel                        | Hosting                                                                             | Served globally, with the voice functions in Mumbai |
| Cloudflare                    | Domain, DNS, email forwarding                                                       | Global                                              |
| Upstash                       | Rate limiting                                                                       | India (Mumbai)                                      |
| Sentry                        | Error reports                                                                       | USA                                                 |

What each sees:

- Sarvam AI sees your audio and text for the assistant's voice.
- Claude on Bedrock sees the text of your request and needed context, to make a structured command. It never sees your keys.
- Jupiter and Helius see wallet addresses and transaction data.
- PublicNode sees your IP address and your wallet address, because your browser reads Solana through it to check every transaction before you approve. When you approve a send or a swap, your browser gives the signed transaction to VoxSol's server, which passes it to Helius. If you use the AI allowance, your browser sends its Stop and Move home transactions to Solana itself, through PublicNode, so they work even when VoxSol's server does not.
- If you connect an app such as Claude, that app sees what you allow it to read: your balances, your contacts' names with shortened addresses, your recent activity, and the status of what it asked for. It can ask you to approve a payment or a swap, which you check in VoxSol and approve or decline. It is run by another company under its own policy.

Your data goes outside India to some of these services. Where we can, we pick India regions.

We may also share data when the law requires, to respond to valid legal orders, or to protect the Service and users. We tell you when we can.

## 4. On-chain data is public and permanent

Solana transactions, your wallet address and your balances are public on the blockchain. Nobody, including us, can delete or change them. Do not put personal information in memos.

## 5. How long we keep data

| Data                         | Kept                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Voice audio                  | Not stored. Discarded right after transcription                                                                                                                                                                    |
| Transcripts                  | Up to 30 days for safety review, or until you delete them sooner                                                                                                                                                   |
| Audit log                    | A hash of each transcript, plus the intent, simulation summary and transaction signature. Kept while your account exists. After you ask to delete it, it is removed once 7 days have passed, usually the day after |
| Server logs                  | 180 days, in India                                                                                                                                                                                                 |
| Requests from connected apps | About 30 days after they are made                                                                                                                                                                                  |
| Account data                 | Until you delete your account. After you ask, it is removed once 7 days have passed, usually the day after                                                                                                         |

Deleting your account in VoxSol does not delete your login and wallet at Privy, so that you can still reach your money. To remove those too, write to support@voxsol.app after you move your money or export your key.

We may keep data longer where the law requires it.

## 6. Security

We use encryption in transit, access controls, passkeys, transaction simulation and rate limits. No system is perfectly safe. If a security incident affects you, we will tell you promptly, and we notify CERT-In within 6 hours where required.

## 7. Your rights

Under the DPDP Act you can:

- ask for access to your data and a summary of how it is used;
- ask us to correct or complete it;
- ask us to delete it (delete your account in the app, which takes 7 days and can be undone until then, or write to us);
- withdraw your consent;
- nominate another person to exercise your rights if you die or cannot act; and
- raise a grievance.

Write to support@voxsol.app. We reply within 30 days. If you are not satisfied, you may complain to the Data Protection Board of India.

## 8. Age

VoxSol is for adults (18 and older) living in India. We ask you to confirm this. We do not knowingly collect data from children. If we learn a user is under 18, we close the account.

## 9. Cookies and storage

We use only essential cookies, for sign-in and security. We use no advertising or tracking cookies, and no third-party analytics at launch.

## 10. Changes

We will post updates here with a new date, and tell you in the app for significant changes.

## 11. Contact

support@voxsol.app
Karan Singh Bisht, Bhopal, Madhya Pradesh, India
