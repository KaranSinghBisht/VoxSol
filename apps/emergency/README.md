# Emergency page

A static page for the day voxsol.app is down, gone, or not trusted. Someone who holds their exported VoxSol key in Phantom, Solflare, or Backpack can see their AI allowance accounts, remove the AI's roles (Stop), and bring the money back to that wallet (Move home).

The page bundles this repository's own `@voxsol/allowance` and `@voxsol/solana` packages. Those packages are not published to npm. The build copies their code into the page, so the page does not call voxsol.app and it does not talk to any VoxSol server. The wallet signs. The page never sees a key.

## What a person does

Open the page in a browser where Phantom, Solflare, or Backpack is installed.

The node field is empty by default, which means PublicNode (`https://solana-rpc.publicnode.com`). A pasted address must be https, with no user name, password, or fragment. The page shows the origin only, and it keeps the address in memory for that tab. Before it uses a node, it checks that the node's genesis hash is Solana mainnet. When the address is not PublicNode, the page also asks PublicNode. It still shows the chosen node's allowances and their Stop and Move home buttons when PublicNode cannot be reached or the two reads disagree, and it says in one sentence that what you see comes from the chosen node alone. The two reads have to agree before the page says that nothing was found, or that a signature is final on both nodes. When the chosen node has called a signature final and PublicNode has not, the page keeps that signature on screen, names the chosen node, and still treats the allowance as on.

Connect the wallet. The list shows a wallet only when it speaks Solana mainnet and can connect and sign. If it offers more than one Solana mainnet account, choose the account that owns the allowance. That account is the allowance root.

Look for allowances. The page derives the same ids the VoxSol app uses, from `@voxsol/allowance`, and reads them from the chosen node. It shows each account that has a role, spendable money, or a balance it could not safely ignore. It says what each role can do, and what the account holds.

Stop plans the removal with `@voxsol/allowance`, compiles it with a fresh blockhash, simulates it on the chosen node, and checks the result before the wallet is asked to sign. Move home does the same for bringing listed money back. The page says, in English or Hindi, what will happen, and it names the node in the "none found" and "final" sentences. Sign and send only after that. If the preview is more than 20 seconds old, the page prepares it again and asks for Sign again. The signature is sent through the node that was checked, not through whatever is in the box at that moment. A signature that has been sent and is not yet final is not treated as done, and an unconfirmed Stop is treated as still on.

The page does not set up an allowance, and it does not spend. If the page is opened inside a frame, it asks you to open it directly and does nothing else.

## How to host it

The page has to live on an origin that hosts nothing else. A GitHub user or organization site such as `https://<name>.github.io/<repo>/` shares its origin with every other Pages site of that account. A service worker or a script on any of those sites can rewrite this page while the address bar still shows the real URL. No Content-Security-Policy in this page can stop a same-origin script. Use a GitHub organization that hosts nothing but this page, and do not add another Pages site to it.

Karan hosts it like this, each step once, in this order:

1. Fork the repo into that organization with every branch. Untick "Copy the main branch only". A fork that copies only the default branch gets `main`, which is still v1, so the workflow never appears.
2. In the fork, make `v2` the default branch until v2 becomes `main`. GitHub runs a workflow that is started by hand only from the default branch, so "Run workflow" does not appear while `main` is the default.
3. In Actions, disable the other two workflows, `sanctions-refresh` and `swig-live`. Enabling Actions starts them. `sanctions-refresh` runs every 6 hours and fails without its secrets.
4. Set Pages to "GitHub Actions". A fork does not copy environments, and GitHub creates `github-pages` only when Pages is set to "GitHub Actions". Skip the template GitHub offers, because this repo already has the workflow.
5. In Settings, Environments, `github-pages`, allow the release tags under deployment branches and tags, as one pattern. That environment otherwise allows only the default branch, so a run from a tag is refused.
6. Run "Emergency page" from a tag. The workflow is started by hand. It does not run on push.

Afterwards, check the deployed page's commit, and check that the address bar shows the organization's own `github.io` address.

The workflow installs with the frozen lockfile, runs this package's tests, builds `apps/emergency`, and deploys `dist` with GitHub's Pages actions.

Anyone can rebuild that same commit and compare the files. Check out the tag, run `pnpm install --frozen-lockfile`, then `pnpm --filter @voxsol/emergency build`, and compare `apps/emergency/dist` with the files the site is serving.

The build uses relative URLs, so the files work at a project site and at a user site. `.nojekyll` tells GitHub Pages to serve the files as they are, without Jekyll. Do not point this site at voxsol.app. Do not add analytics, a font host, or another script. The Content-Security-Policy is in `index.html`: scripts and styles come from the page itself, and connections are allowed to https only.

## Local commands

`pnpm --filter @voxsol/emergency dev` serves the page on your machine. `pnpm --filter @voxsol/emergency test` runs the checks. A local server is not required for the published page.
