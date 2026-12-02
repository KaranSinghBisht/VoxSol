# @voxsol/solana

A placeholder. This package will hold VoxSol's Solana code:

- **Kit helpers** on `@solana/kit` 8: RPC clients, transaction building and decoding.
- **The Jupiter client**: Swap V2 (`/order`, `/execute`, `/build`), Price V3 and Tokens V2. Server-side only, so the API key never reaches the browser.
- **The Swig adapter**: Swig's SDK is built for Kit 2, so an adapter at this boundary bridges it to Kit 8.
- **The transaction checker** the browser runs before every signature: the program and instruction allowlist, the expected signers and fee payer, an independent simulation, and a comparison of the balance changes against what the user approved.
