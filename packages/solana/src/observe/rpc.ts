import {
  getBase64Encoder,
  isAddress,
  type Address,
  type Base64EncodedWireTransaction,
  type GetMultipleAccountsApi,
  type Rpc,
  type SimulateTransactionApi,
} from '@solana/kit';
import * as z from 'zod';
import type { RawAccount } from './accounts';
import type { SimulationAnswer } from './types';

/** The accounts the check reads before simulating, and the slot it read them at. */
export interface AccountsSnapshot {
  readonly slot: bigint;
  readonly accounts: readonly (RawAccount | null)[];
}

/**
 * The two RPC calls the check makes, on the browser's own connection (a
 * Helius secure RPC URL or a second provider, never VoxSol's server). Inject
 * a fake in tests; use createObservationRpc for a Kit RPC.
 */
export interface ObservationRpc {
  /** `getMultipleAccounts`, base64 data, at `confirmed`. */
  getAccounts(addresses: readonly Address[]): Promise<AccountsSnapshot>;
  /**
   * `simulateTransaction` on the exact bytes: base64, `sigVerify: false`
   * (the user hasn't signed yet), `replaceRecentBlockhash: false` (simulate
   * what will be signed), `confirmed`, `minContextSlot` no older than the
   * snapshot, and `accounts` asking for the same addresses' post-state.
   */
  simulate(
    wire: string,
    addresses: readonly Address[],
    minContextSlot: bigint,
  ): Promise<SimulationAnswer>;
}

const address = z.string().refine((value) => isAddress(value));

const rpcAccount = z
  .object({
    data: z.tuple([z.string(), z.literal('base64')]),
    executable: z.boolean(),
    lamports: z.bigint().nonnegative(),
    owner: address,
  })
  .nullable();

const accountsResponse = z.object({
  context: z.object({ slot: z.bigint() }),
  value: z.array(rpcAccount),
});

const tokenBalance = z.object({
  accountIndex: z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]),
  uiTokenAmount: z.object({ amount: z.string().regex(/^[0-9]{1,20}$/) }),
});

const simulationResponse = z.object({
  value: z.object({
    err: z.unknown(),
    accounts: z.array(rpcAccount).nullable(),
    fee: z.bigint().nullish(),
    preBalances: z.array(z.bigint()).nullish(),
    preTokenBalances: z.array(tokenBalance).nullish(),
    loadedAddresses: z.object({ writable: z.array(address), readonly: z.array(address) }).nullish(),
  }),
});

type RpcAccount = z.infer<typeof rpcAccount>;

function rawAccount(account: RpcAccount): RawAccount | null {
  if (account === null) return null;
  return {
    lamports: account.lamports,
    programOwner: account.owner,
    executable: account.executable,
    data: Uint8Array.from(getBase64Encoder().encode(account.data[0])),
  };
}

/** Turns a parsed simulation response into the check's answer. Exported for tests. */
export function simulationAnswer(response: unknown): SimulationAnswer {
  const { value } = simulationResponse.parse(response);
  return {
    failed: value.err !== null,
    accounts: value.accounts?.map(rawAccount) ?? null,
    fee: value.fee ?? null,
    preBalances: value.preBalances ?? null,
    preTokenBalances:
      value.preTokenBalances?.map((balance) => ({
        accountIndex: Number(balance.accountIndex),
        amount: BigInt(balance.uiTokenAmount.amount),
      })) ?? null,
    loadedAddresses: value.loadedAddresses
      ? {
          writable: value.loadedAddresses.writable,
          readonly: value.loadedAddresses.readonly,
        }
      : null,
  };
}

/**
 * The observation calls on a Kit RPC. Responses are validated before use: a
 * malformed one throws, and the check turns any throw into the fixed
 * `simulation_unavailable`, never the RPC's text.
 */
export function createObservationRpc(
  rpc: Rpc<GetMultipleAccountsApi & SimulateTransactionApi>,
): ObservationRpc {
  return {
    async getAccounts(addresses) {
      const response = await rpc
        .getMultipleAccounts([...addresses], { commitment: 'confirmed', encoding: 'base64' })
        .send();
      const parsed = accountsResponse.parse(response);
      return { slot: parsed.context.slot, accounts: parsed.value.map(rawAccount) };
    },
    async simulate(wire, addresses, minContextSlot) {
      const response = await rpc
        .simulateTransaction(wire as Base64EncodedWireTransaction, {
          encoding: 'base64',
          commitment: 'confirmed',
          sigVerify: false,
          replaceRecentBlockhash: false,
          minContextSlot,
          accounts: { addresses: [...addresses], encoding: 'base64' },
        })
        .send();
      return simulationAnswer(response);
    },
  };
}
