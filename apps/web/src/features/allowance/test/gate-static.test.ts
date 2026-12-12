import {
  AccountRole,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getAddressDecoder,
  pipe,
  setTransactionMessageFeePayer,
  type Address,
  type Blockhash,
  type Instruction,
} from '@solana/kit';
import {
  findSwigAccounts,
  findSwigWalletAddress,
  getSignInstruction,
  planStopAi,
  SWIG_PROGRAM_ADDRESS,
  type PlannedTransaction,
} from '@voxsol/allowance';
import { COMPUTE_BUDGET_PROGRAM } from '@voxsol/solana/check';
import type { AllowanceChain, ExitFacts } from '../gate/types';
import { PASSKEY_COMPUTE } from '../gate/constants';
import { claimerOf } from '../gate/expected';
import { commitExit } from '../gate/commit';
import { compileExit } from '../gate/finalize';
import { staticCheck } from '../gate/static-check';
import { throwawayWallet } from '@/features/signing/test/checked-send';
import { describe, expect, it } from 'vitest';

const BLOCKHASH = getAddressDecoder().decode(new Uint8Array(32).fill(250)) as unknown as Blockhash;

function facts(session: Address, config: Address, wallet: Address): ExitFacts {
  return {
    account: {
      kind: 'ours',
      n: 0,
      config,
      view: {
        root: session,
        rentClaimer: null,
        nextRoleId: 1,
        roles: [],
        tailKinds: [],
        slot: 0n,
      },
      hasRoles: true,
      rentClaimer: null,
      data: new Uint8Array(),
    },
    balances: {
      wallet,
      walletLamports: 0n,
      rentExemptMinimum: 0n,
      wrappedSol: null,
      tokens: [],
      stuck: [],
    },
    session,
  };
}

function chain(simulated: { count: number }): AllowanceChain {
  return {
    getLatestBlockhash: () =>
      Promise.resolve({
        ok: true,
        value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1_000n, slot: 1n },
      }),
    simulateExact: () => {
      simulated.count += 1;
      return Promise.resolve({ ok: false, reason: 'simulation_failed' });
    },
    getMinimumBalanceForRentExemption: () => Promise.resolve({ ok: true, value: 0n }),
    sendTransaction: () => Promise.resolve({ ok: true, value: 'sig' }),
    check: {
      loadLookupTables: () => Promise.resolve({} as Record<Address, readonly Address[]>),
    },
    getSignatureStatus: () => Promise.resolve({ ok: false, failure: 'unreachable' }),
    getFinalizedPoint: () => Promise.resolve({ ok: false, failure: 'unreachable' }),
    historyWindow: () => null,
  };
}

async function plannedStop(): Promise<{
  planned: PlannedTransaction;
  session: Address;
  config: Address;
}> {
  const session = (await throwawayWallet()).address;
  const id = crypto.getRandomValues(new Uint8Array(32));
  const { config } = await findSwigAccounts(id);
  const result = planStopAi({
    config,
    by: 'main',
    key: session,
    roleIds: [1],
    rentClaimer: null,
    computeBudget: PASSKEY_COMPUTE,
  });
  if (!result.ok) throw new Error(result.refusal.code);
  return { planned: result.value, session, config };
}

function withExtra(planned: PlannedTransaction, extra: Instruction): PlannedTransaction {
  return { ...planned, message: appendTransactionMessageInstructions([extra], planned.message) };
}

function withPrice(planned: PlannedTransaction, microLamports: bigint): PlannedTransaction {
  const instructions = planned.message.instructions.map((instruction, index) => {
    if (index !== 1) return instruction;
    const data = new Uint8Array(9);
    data[0] = 3;
    new DataView(data.buffer).setBigUint64(1, microLamports, true);
    return { programAddress: instruction.programAddress, data };
  });
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayer(planned.signer.address, draft),
    (draft) => appendTransactionMessageInstructions(instructions, draft),
  );
  return { ...planned, message };
}

describe('the gate refuses a transaction before it simulates', () => {
  it('turns a config that does not decode into invalid_expected', () => {
    const session = getAddressDecoder().decode(new Uint8Array(32).fill(3));
    expect(claimerOf(new Uint8Array(), session)).toEqual({ ok: false, code: 'invalid_expected' });
    const header = new Uint8Array(48);
    header[0] = 1;
    header[34] = 1;
    expect(claimerOf(header, session)).toEqual({ ok: false, code: 'invalid_expected' });
  });

  it('refuses an instruction the exit is not allowed to carry', async () => {
    const { planned, session, config } = await plannedStop();
    const wallet = (await throwawayWallet()).address;
    const extra: Instruction = {
      programAddress: '11111111111111111111111111111111' as Address,
      data: new Uint8Array(),
    };
    const hostile = {
      ...planned,
      message: appendTransactionMessageInstructions([extra], planned.message),
    };
    const simulated = { count: 0 };
    const gated = await commitExit(
      facts(session, config, wallet),
      hostile,
      { chain: chain(simulated), now: () => 1_000 },
      false,
      1_000,
    );
    expect(gated).toEqual({ ok: false, code: 'program_not_allowed' });
    expect(simulated.count).toBe(0);
  });

  it('refuses a priority fee above the ceiling before simulateExact', async () => {
    const { planned, session, config } = await plannedStop();
    const wallet = (await throwawayWallet()).address;
    const simulated = { count: 0 };
    const gated = await commitExit(
      facts(session, config, wallet),
      withPrice(planned, 1_000_000n),
      { chain: chain(simulated), now: () => 1_000 },
      false,
      1_000,
    );
    expect(gated).toEqual({ ok: false, code: 'fee_too_high' });
    expect(simulated.count).toBe(0);
  });

  it('refuses a second signer', async () => {
    const { planned, session, config } = await plannedStop();
    const second = (await throwawayWallet()).address;
    const simulated = { count: 0 };
    const gated = await commitExit(
      facts(session, config, second),
      withExtra(planned, {
        programAddress: COMPUTE_BUDGET_PROGRAM,
        accounts: [{ address: second, role: AccountRole.READONLY_SIGNER }],
        data: new Uint8Array([2, 0, 0, 0, 0]),
      }),
      { chain: chain(simulated), now: () => 1_000 },
      false,
      1_000,
    );
    expect(gated).toEqual({ ok: false, code: 'extra_signer' });
    expect(simulated.count).toBe(0);
  });

  it('refuses to run any program inside SignV2 but the token and system programs', async () => {
    const { planned, session, config } = await plannedStop();
    const wallet = await findSwigWalletAddress(config);
    const stranger = (await throwawayWallet()).address;
    const simulated = { count: 0 };
    const gated = await commitExit(
      facts(session, config, wallet),
      withExtra(
        planned,
        getSignInstruction({
          swig: config,
          wallet,
          roleId: 0,
          authority: session,
          inner: [{ programAddress: stranger, data: new Uint8Array([1]) }],
        }),
      ),
      { chain: chain(simulated), now: () => 1_000 },
      false,
      1_000,
    );
    expect(gated).toEqual({ ok: false, code: 'inner_program' });
    expect(simulated.count).toBe(0);
  });

  it('refuses a transaction already signed, or one that never calls Swig', async () => {
    const { planned, session } = await plannedStop();
    const compiled = await compileExit(planned, chain({ count: 0 }));
    if (!compiled.ok) throw new Error(compiled.code);
    const tx = compiled.value.decoded;
    expect(staticCheck(tx, session, 'stop').ok).toBe(true);
    const signers = tx.signers.map((signer) => ({ ...signer, signed: true }));
    expect(staticCheck({ ...tx, signers }, session, 'stop')).toEqual({
      ok: false,
      code: 'signature_present',
    });
    const instructions = tx.instructions.filter(
      (instruction) => instruction.programAddress !== SWIG_PROGRAM_ADDRESS,
    );
    expect(staticCheck({ ...tx, instructions }, session, 'stop')).toEqual({
      ok: false,
      code: 'malformed_transaction',
    });
  });

  it('says the chain is unavailable when there is no blockhash to build on', async () => {
    const { planned, session, config } = await plannedStop();
    const simulated = { count: 0 };
    const gated = await commitExit(
      facts(session, config, session),
      planned,
      {
        chain: {
          ...chain(simulated),
          getLatestBlockhash: () => Promise.resolve({ ok: false, failure: 'unreachable' }),
        },
        now: () => 1_000,
      },
      false,
      1_000,
    );
    expect(gated).toEqual({ ok: false, code: 'chain_unavailable' });
    expect(simulated.count).toBe(0);
  });

  it('refuses a fee payer that is not the session', async () => {
    const { planned, config } = await plannedStop();
    const wallet = (await throwawayWallet()).address;
    const other = (await throwawayWallet()).address;
    const simulated = { count: 0 };
    const gated = await commitExit(
      facts(other, config, wallet),
      planned,
      { chain: chain(simulated), now: () => 1_000 },
      false,
      1_000,
    );
    expect(gated).toEqual({ ok: false, code: 'fee_payer' });
    expect(simulated.count).toBe(0);
  });
});
