import type { Address } from '@solana/kit';
import type { RawAccount, SimulationAnswer } from '@voxsol/solana/observe';
import type { LiteSVM } from 'litesvm';
import { accountAt } from './spend-chain';

/** What a crafted simulation changes in one token account. */
export interface Delta {
  readonly at: Address;
  readonly tokens: bigint;
  readonly lamports?: bigint;
}

export function amountOf(account: RawAccount): bigint {
  return new DataView(
    account.data.buffer,
    account.data.byteOffset,
    account.data.byteLength,
  ).getBigUint64(64, true);
}

export function withAmount(
  account: RawAccount,
  amount: bigint,
  lamports = account.lamports,
): RawAccount {
  const data = Uint8Array.from(account.data);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  return { ...account, data, lamports };
}

/** A simulation that moves exactly these amounts, for a route LiteSVM's stand-in Jupiter cannot run. */
export function moved(
  svm: LiteSVM,
  deltas: readonly Delta[],
): (addresses: readonly Address[]) => SimulationAnswer {
  return (addresses) => ({
    failed: false,
    accounts: addresses.map((at) => {
      const account = accountAt(svm, at);
      const delta = deltas.find((item) => item.at === at);
      if (account === null || delta === undefined) return account;
      const lamports = account.lamports + (delta.lamports ?? 0n);
      return withAmount(account, amountOf(account) + delta.tokens, lamports);
    }),
    fee: null,
    preBalances: null,
    preTokenBalances: null,
    loadedAddresses: null,
  });
}

/** A simulation the program refused. */
export const SIMULATION_FAILED: SimulationAnswer = {
  failed: true,
  accounts: null,
  fee: null,
  preBalances: null,
  preTokenBalances: null,
  loadedAddresses: null,
};
