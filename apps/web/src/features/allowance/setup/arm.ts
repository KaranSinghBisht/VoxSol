import type { Address } from '@solana/kit';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { BookEntry } from '@/features/contacts/verify-book';
import { hasSpendableFunds, readBalances } from '../balances';
import type { ClassifiedAccount } from '../discover';
import { discoverAllowances } from '../discover';
import { browserPersistence } from '../device/persistence';
import { openDeviceKeyStore } from '../device/store';
import { draftSetup, type DraftResult } from '../draft-setup';
import type { AllowancePresetRecord } from '../presets';
import type { SolFeed } from '../sizing';
import { balancesRead, discoveryRead, oneAccount } from './chain-reads';

export type Drafted = Extract<DraftResult, { ok: true }>;

export type Armed = { readonly ok: true; readonly draft: Drafted } | { readonly ok: false };

async function occupancyOf(
  chain: BrowserChain,
  wallet: Address,
  accounts: readonly ClassifiedAccount[],
): Promise<{ config: Address; hasMoney: boolean }[] | null> {
  const rows: { config: Address; hasMoney: boolean }[] = [];
  const read = balancesRead(chain);
  for (const account of accounts) {
    if (account.kind !== 'ours') continue;
    const balances = await readBalances(account.config, wallet, read);
    if (!balances.ok) return null;
    rows.push({ config: account.config, hasMoney: hasSpendableFunds(balances.balances) });
  }
  return rows;
}

export function presetRecord(userId: string, draft: Drafted): AllowancePresetRecord {
  return {
    userId,
    n: draft.n,
    id: draft.id,
    config: draft.config,
    device: draft.plan.preset.device,
    preset: draft.plan.preset,
  };
}

/** The draft, from a fresh scan and fresh recipient accounts. Failure is one result, not a thrown code. */
export async function armSetup(input: {
  readonly chain: BrowserChain;
  readonly userId: string;
  readonly wallet: Address;
  readonly contacts: readonly BookEntry[];
  readonly amounts: { readonly sol: bigint; readonly usdc: bigint; readonly usdt: bigint };
  readonly quote: number;
  readonly sol: SolFeed;
}): Promise<Armed> {
  const discovery = await discoverAllowances(input.wallet, discoveryRead(input.chain));
  if (!discovery.ok) return { ok: false };
  const occupancy = await occupancyOf(input.chain, input.wallet, discovery.accounts);
  if (occupancy === null) return { ok: false };
  const draft = await draftSetup(
    {
      userId: input.userId,
      wallet: input.wallet,
      contacts: input.contacts,
      amounts: input.amounts,
      quote: input.quote,
      sol: input.sol,
      discovery,
      occupancy,
      recipient: (owner) => oneAccount(input.chain, owner),
    },
    { store: await openDeviceKeyStore(), persistence: browserPersistence },
  );
  return draft.ok ? { ok: true, draft } : { ok: false };
}
