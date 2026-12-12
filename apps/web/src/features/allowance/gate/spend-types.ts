import type { Address } from '@solana/kit';
import type { AllowancePreset, AllowanceView } from '@voxsol/allowance';
import type { SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import type { RawAccount, SimulationAnswer } from '@voxsol/solana/observe';
import type { AllowanceBalances } from '../balances';
import type { GateCode } from './constants';
import type { Journal } from './journal';
import type { Delay } from './journal-wait';
import type { AllowancePermit } from './permit';
import type { SetupPin } from './setup-landed';
import type { AllowanceChain } from './types';

/** The chain methods a spend uses. The gate does not read the pin module. */
export interface SpendChain {
  getLatestBlockhash: AllowanceChain['getLatestBlockhash'];
  readonly check: AllowanceChain['check'];
  sendTransaction: AllowanceChain['sendTransaction'];
  getAccounts(
    addresses: readonly Address[],
  ): Promise<{ readonly slot: bigint; readonly accounts: readonly (RawAccount | null)[] } | null>;
  /**
   * Simulate at a node at least as far along as `minContextSlot`. The slot
   * in the answer is the one that node had reached.
   */
  simulate(
    wire: string,
    addresses: readonly Address[],
    minContextSlot: bigint,
  ): Promise<{ readonly slot: bigint; readonly answer: SimulationAnswer } | null>;
  readOracle(minContextSlot: bigint): Promise<SolUsdPrice | null>;
}

/** One fresh read: account bytes, balances, pin, and the preset with the loaded device key. */
export interface SpendLoaded {
  readonly config: Address;
  readonly bytes: Uint8Array;
  readonly slot: bigint;
  readonly view: AllowanceView;
  readonly balances: AllowanceBalances;
  readonly pin: SetupPin;
  readonly preset: AllowancePreset;
  readonly feeLamports: bigint;
  readonly device: Address;
  /** The main wallet. Rent this transaction does not free is not sent anywhere. */
  readonly session: Address;
}

export interface RouteAccount {
  readonly address: Address;
  readonly isSigner: boolean;
  readonly isWritable: boolean;
}

export interface RouteInstruction {
  readonly programAddress: Address;
  readonly accounts: readonly RouteAccount[];
  readonly data: Uint8Array;
}

export interface PayAsk {
  readonly contact: Address;
  readonly mint: Address;
  readonly amount: bigint;
  /** A role named by a caller or a server. It is never the role that is built. */
  readonly claimedRole?: number;
}

export interface TradeAsk {
  readonly inputMint: Address;
  readonly outputMint: Address;
  readonly amount: bigint;
  readonly minimum: bigint;
  readonly instructions: {
    readonly setup: readonly RouteInstruction[];
    readonly swap: RouteInstruction;
    readonly cleanup: RouteInstruction | null;
    readonly other: readonly RouteInstruction[];
  };
  readonly addressLookupTables: Readonly<Record<string, readonly Address[]>>;
  readonly claimedRole?: number;
}

export interface SpendDeps {
  readonly userId: string;
  readonly journal: Journal;
  readonly now: () => number;
  readonly chain: SpendChain;
  readonly load: () => Promise<SpendLoaded | null>;
  readonly delay?: Delay;
}

export type SpendRefusal = {
  readonly ok: false;
  readonly code: GateCode;
  readonly left?: bigint;
  readonly risesAt?: bigint | null;
  readonly held?: bigint;
  readonly have?: bigint;
  readonly need?: bigint;
};

export type SpendResult = { readonly ok: true; readonly permit: AllowancePermit } | SpendRefusal;
