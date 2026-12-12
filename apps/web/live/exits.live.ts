/**
 * A rehearsal of the allowance's two ways out on mainnet, with nothing
 * signed and nothing sent: Stop and Move home, through the gate, on real
 * Swig accounts other people made, simulated by the browser's own node as
 * if their root had signed. VoxSol's own allowances are tested on the real
 * program in LiteSVM; this shows the same code on the real chain: real rent,
 * real tokens, the real node and its limits.
 */
import type { Address } from '@solana/kit';
import { readAllowance, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { readBalances } from '@/features/allowance/balances';
import {
  gateMoveHome,
  gateStop,
  gateStopAndHome,
  type ExitFacts,
  type ExitResult,
} from '@/features/allowance/gate';
import { createBrowserChain } from '@/features/chain/browser-chain';
import { DEFAULT_SOLANA_RPC_URLS } from '@/features/chain/endpoints';
import { say } from './support';

const chain = createBrowserChain([...DEFAULT_SOLANA_RPC_URLS]);
const read = (addresses: readonly Address[]) => chain.check.rpc.getAccounts(addresses);
const BOTH = { unwrapSol: true, closeTokenAccounts: true };
/** A root that can pay a fee and still be worth trying. */
const ENOUGH_SOL = 5_000_000n;

/** Swig accounts on mainnet, from Helius (the browser's node can't list a program's accounts). */
async function swigAccounts(): Promise<Address[]> {
  const key = process.env.HELIUS_API_KEY ?? '';
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getProgramAccountsV2',
    params: [
      SWIG_PROGRAM_ADDRESS,
      { encoding: 'base64', limit: 400, dataSlice: { offset: 0, length: 0 } },
    ],
  };
  const answer = await fetch('https://mainnet.helius-rpc.com/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify(body),
  });
  const { result } = (await answer.json()) as { result: { accounts: { pubkey: Address }[] } };
  return result.accounts.map((each) => each.pubkey);
}

async function factsOf(config: Address): Promise<ExitFacts | null> {
  const { accounts, slot } = await read([config]);
  const raw = accounts[0];
  if (raw === null || raw === undefined) return null;
  let view;
  try {
    view = readAllowance(Uint8Array.from(raw.data), slot);
  } catch {
    return null;
  }
  const root = view.root;
  if (root === null || view.roles.length < 2) return null;
  const balances = await readBalances(config, root, {
    account: async (at) => (await read([at])).accounts[0] ?? null,
    accounts: read,
    rentExemption: async (length) => {
      const rent = await chain.getMinimumBalanceForRentExemption(length);
      if (!rent.ok) throw new Error('no rent');
      return rent.value;
    },
  });
  const account: ExitFacts['account'] = {
    kind: 'ours',
    n: 0,
    config,
    view,
    hasRoles: true,
    rentClaimer: view.rentClaimer,
    data: Uint8Array.from(raw.data),
  };
  return {
    account,
    session: root,
    balances: balances.ok ? balances.balances : null,
  };
}

function words(result: ExitResult): string {
  if (!result.ok) return `refused (${result.code})`;
  const { operation, removedRoleIds, feeLamports, observed, stuck } = result.permit.summary;
  const moved = observed.movements.map(
    (each) => `${each.mint.slice(0, 4)} +${String(each.arrives)}`,
  );
  return `${operation}: roles ${removedRoleIds.join(',') || 'none'}, fee ${String(feeLamports)}, home ${moved.join(' ') || 'nothing'}, stuck ${String(stuck.length)}`;
}

describe('the ways out, on mainnet', () => {
  it('stops and brings home, or refuses with a reason, on real accounts', async () => {
    const outcomes: ExitResult[] = [];
    let tried = 0;
    for (const config of await swigAccounts()) {
      if (tried >= 4) break;
      const facts = await factsOf(config);
      if (facts === null) continue;
      const root = (await read([facts.session])).accounts[0];
      if ((root?.lamports ?? 0n) < ENOUGH_SOL) continue;
      tried += 1;
      const deps = { chain, now: Date.now };
      const again = () => factsOf(config);
      const results = [
        await gateStop(again, deps),
        await gateStopAndHome(again, BOTH, deps),
        await gateMoveHome(again, BOTH, deps),
      ];
      outcomes.push(...results);
      say(`${config.slice(0, 8)}: ${results.map(words).join(' | ')}`);
    }
    expect(tried, 'no Swig account with a funded key for a root').toBeGreaterThan(0);
    // Other apps make roots that may not remove roles: Swig itself refuses those.
    const reasons = outcomes.flatMap((each) => (each.ok ? [] : [each.code]));
    for (const reason of reasons) expect(['simulation_failed', 'nothing_to_do']).toContain(reason);
    expect(outcomes.some((each) => each.ok)).toBe(true);
  }, 300_000);
});
