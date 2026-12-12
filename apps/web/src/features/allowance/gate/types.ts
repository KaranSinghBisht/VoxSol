import type { Address } from '@solana/kit';
import type { ClassifiedAccount } from '@voxsol/allowance';
import type { LookupTableLoader } from '@voxsol/solana/decode';
import type { ExactResult, SimulateExactRequest } from '@/features/chain/simulate-exact';
import type {
  FinalizedPoint,
  LatestBlockhash,
  SignatureSeen,
  Sourced,
} from '@/features/chain/browser-chain';
import type { ChainResult } from '@/features/chain/json-rpc';
import type { AllowanceBalances } from '../balances';
import type { AllowanceOperation } from './constants';

/** What one read of the chain just returned. The clock is not part of the read. */
export interface ExitFacts {
  readonly account: Extract<ClassifiedAccount, { kind: 'ours' }>;
  /** What it holds, or null when that couldn't be read: the AI can be stopped all the same. */
  readonly balances: AllowanceBalances | null;
  readonly session: Address;
}

/** The two switches on Move home. The gate may turn either off. It never turns one on. */
export interface ExitChoices {
  readonly unwrapSol: boolean;
  readonly closeTokenAccounts: boolean;
}

/** The chain and the clock. Every attempt of an exit reads again, then asks `now`. */
export interface ExitDeps {
  readonly chain: AllowanceChain;
  /** The wall clock (`Date.now`). The permit keeps it, and is timed by it to the end. */
  readonly now: () => number;
}

/**
 * One signed exit the browser can follow without the journal. `signature`
 * is read from the signed bytes. `lifeBound` is the last valid block height
 * plus the send feature's lag.
 */
export interface SentAllowance {
  readonly signature: string;
  readonly operation: AllowanceOperation;
  readonly config: Address;
  readonly signedWire: Uint8Array;
  readonly lifeBound: bigint;
}

/**
 * The chain methods the gate, the submit, and the follow use. `BrowserChain`
 * has all of them. A test double does not have to implement a swap.
 */
export interface AllowanceChain {
  getLatestBlockhash(minContextSlot?: bigint): Promise<ChainResult<LatestBlockhash>>;
  simulateExact(request: SimulateExactRequest): Promise<ExactResult>;
  getMinimumBalanceForRentExemption(dataLength: number): Promise<ChainResult<bigint>>;
  sendTransaction(encodedTransaction: string): Promise<ChainResult<string>>;
  readonly check: { readonly loadLookupTables: LookupTableLoader };
  getSignatureStatus(signature: string): Promise<ChainResult<Sourced<SignatureSeen>>>;
  getFinalizedPoint(): Promise<ChainResult<Sourced<FinalizedPoint>>>;
  historyWindow(source: string): bigint | null;
}
