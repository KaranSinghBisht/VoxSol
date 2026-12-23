/**
 * Whether Swig's program on mainnet is still the build this app was checked
 * against, asked the way the browser asks before it signs. The other
 * rehearsals of the allowance run on a copy of the chain that holds the
 * checked build, so they cannot see an upgrade: from 16 to 24 Dec 2026 they
 * passed while the app refused every setup, payment and swap.
 */
import { expect, it } from 'vitest';
import { createBrowserChain } from '@/features/chain/browser-chain';
import { DEFAULT_SOLANA_RPC_URLS } from '@/features/chain/endpoints';
import { setupPin } from '@/features/allowance/setup/chain-pin';
import { say } from './support';

it('the allowance is not paused: Swig on mainnet is the build VoxSol checked', async () => {
  const pin = await setupPin(createBrowserChain([...DEFAULT_SOLANA_RPC_URLS]))();
  say(`  Swig on mainnet: ${pin.ok ? 'the checked build' : pin.problem}`);
  expect(pin, 'See "Watching for upgrades" in packages/allowance/README.md.').toMatchObject({
    ok: true,
  });
});
