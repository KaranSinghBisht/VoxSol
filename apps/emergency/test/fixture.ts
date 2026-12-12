import { AccountRole, isSignerRole, isWritableRole, type Address } from '@solana/kit';
import {
  getRemoveRoleInstruction,
  getSignInstruction,
  JUPITER_PROGRAM_ADDRESS,
  SWIG_PROGRAM_ADDRESS,
} from '@voxsol/allowance';
import { COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from '@voxsol/solana/check';
import type { DecodedInstruction, DecodedTransaction } from '@voxsol/solana/decode';
import type {
  AccountState,
  ObservedAccount,
  ObservedChange,
  TokenAccountState,
} from '@voxsol/solana/observe';

const BASE = 5_000n;
const PRIORITY = 10_000n;

function system(lamports: bigint): AccountState {
  return { lamports, programOwner: SYSTEM_PROGRAM, executable: false, dataLength: 0, token: null };
}

function swig(lamports: bigint, dataLength: number): AccountState {
  return {
    lamports,
    programOwner: SWIG_PROGRAM_ADDRESS,
    executable: false,
    dataLength,
    token: null,
  };
}

function asDecoded(ix: {
  programAddress: Address;
  accounts?: readonly { address: Address; role: AccountRole }[];
  data?: ArrayLike<number>;
}): DecodedInstruction {
  return {
    programAddress: ix.programAddress,
    accounts: (ix.accounts ?? []).map((account) => ({
      address: account.address,
      signer: isSignerRole(account.role),
      writable: isWritableRole(account.role),
    })),
    data: Uint8Array.from(ix.data ?? []),
  };
}

function exitInstruction(session: Address, operation: 'stop' | 'home'): DecodedInstruction {
  if (operation === 'stop') {
    return asDecoded(
      getRemoveRoleInstruction({
        swig: session,
        payer: session,
        actingRoleId: 0,
        actingAuthority: session,
        roleId: 1,
      }),
    );
  }
  const data = new Uint8Array(12);
  new DataView(data.buffer).setUint32(0, 2, true);
  return asDecoded(
    getSignInstruction({
      swig: session,
      wallet: session,
      roleId: 0,
      authority: session,
      inner: [
        {
          programAddress: SYSTEM_PROGRAM,
          accounts: [
            { address: session, role: AccountRole.WRITABLE },
            { address: session, role: AccountRole.WRITABLE },
          ],
          data,
        },
      ],
    }),
  );
}

export function cleanTransaction(
  session: Address,
  badProgram = false,
  operation: 'stop' | 'home' = 'stop',
): DecodedTransaction {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, 200_000, true);
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, 50_000n, true);
  const budget: DecodedInstruction[] = [
    { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: limit },
    { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: price },
  ];
  if (badProgram) {
    budget.push({ programAddress: JUPITER_PROGRAM_ADDRESS, accounts: [], data: new Uint8Array() });
  }
  budget.push(exitInstruction(session, operation));
  return {
    version: 'legacy',
    feePayer: session,
    signers: [{ address: session, writable: true, signed: false }],
    accounts: [],
    instructions: budget,
    lookupTables: [],
    loadedAddresses: { writable: [], readonly: [] },
    lifetimeToken: '11111111111111111111111111111111',
    messageBytes: new Uint8Array(),
    wire: '',
  };
}

function observed(
  session: Address,
  accounts: readonly ObservedAccount[],
  before: bigint,
  after: bigint,
): ObservedChange {
  return {
    movements: [],
    fee: { payer: session, paidByUser: true, base: BASE, priority: PRIORITY },
    deposits: {
      intoOwnAccounts: 0n,
      refundedFromOwnAccounts: 0n,
      openedForOthers: [],
      openedOwnAccounts: [],
    },
    authorityChanges: [],
    closedAccounts: [],
    wallet: { lamportsBefore: before, lamportsAfter: after },
    accounts,
  };
}

/** A stop whose lamports would pass: rent comes home, and the fee is the page's cap. */
export function stopChange(input: {
  session: Address;
  config: Address;
  released: bigint;
  configLength: number;
  claimer?: Address;
  extra?: ObservedAccount;
}): ObservedChange {
  const configBefore = 5_000_000n;
  const mainBefore = 2_000_000_000n;
  const toMain = input.claimer === undefined ? input.released : 0n;
  const mainAfter = mainBefore - (BASE + PRIORITY) + toMain;
  const accounts: ObservedAccount[] = [
    {
      address: input.config,
      before: swig(configBefore, input.configLength),
      after: swig(configBefore - input.released, input.configLength),
      userControlled: false,
    },
    {
      address: input.session,
      before: system(mainBefore),
      after: system(mainAfter),
      userControlled: true,
    },
  ];
  if (input.claimer !== undefined) {
    accounts.push({
      address: input.claimer,
      before: system(1_000_000n),
      after: system(1_000_000n + input.released),
      userControlled: false,
    });
  }
  if (input.extra !== undefined) accounts.push(input.extra);
  return observed(input.session, accounts, mainBefore, mainAfter);
}

export function tokenDrift(mint: Address, owner: Address, account: Address): ObservedAccount {
  const token = (amount: bigint): TokenAccountState => ({
    mint,
    owner,
    amount,
    delegate: null,
    delegatedAmount: 0n,
    isNative: false,
    closeAuthority: null,
    extensions: new Uint8Array(),
  });
  const base = { programOwner: TOKEN_PROGRAM, executable: false, dataLength: 165 };
  return {
    address: account,
    before: { ...base, lamports: 2_039_280n, token: token(0n) },
    after: { ...base, lamports: 2_039_280n, token: token(1n) },
    userControlled: false,
  };
}

/** A move home of SOL that would pass, apart from any extra account. */
export function homeChange(input: {
  session: Address;
  config: Address;
  wallet: Address;
  solHome: bigint;
  rent: bigint;
  configLength: number;
  extra?: ObservedAccount;
}): ObservedChange {
  const mainBefore = 2_000_000_000n;
  const mainAfter = mainBefore + input.solHome - (BASE + PRIORITY);
  const accounts: ObservedAccount[] = [
    {
      address: input.session,
      before: system(mainBefore),
      after: system(mainAfter),
      userControlled: true,
    },
    {
      address: input.config,
      before: swig(4_000_000n, input.configLength),
      after: swig(4_000_000n, input.configLength),
      userControlled: false,
    },
    {
      address: input.wallet,
      before: system(input.rent + input.solHome),
      after: system(input.rent),
      userControlled: false,
    },
  ];
  if (input.extra !== undefined) accounts.push(input.extra);
  return observed(input.session, accounts, mainBefore, mainAfter);
}
