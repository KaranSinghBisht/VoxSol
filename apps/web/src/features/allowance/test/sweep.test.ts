import { generateKeyPairSigner, getBase64Decoder, lamports, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import type { DecodedInstruction, DecodedTransaction } from '@voxsol/solana/decode';
import type { AccountState, ObservedChange } from '@voxsol/solana/observe';
import { LiteSVM } from 'litesvm';
import { consumePermit, unsignedWire } from '../gate/permit';
import { checkSweepStatic, judgeSweep, SWEEP_FEE } from '../gate/sweep-check';
import { gateSweep } from '../gate/sweep';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import { addressOf } from './helpers';
import { createLiteChain } from './litesvm-chain';

const DEVICE = addressOf(4);
const MAIN = addressOf(2);
const OTHER = addressOf(9);
const BALANCE = 50_000n;
const ROOM = BALANCE - SWEEP_FEE;

function transferData(amount: bigint): Uint8Array {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true);
  view.setBigUint64(4, amount, true);
  return data;
}

function instruction(
  source: Address,
  destination: Address,
  amount: bigint,
  program: Address = SYSTEM_PROGRAM,
): DecodedInstruction {
  return {
    programAddress: program,
    accounts: [
      { address: source, signer: true, writable: true },
      { address: destination, signer: false, writable: true },
    ],
    data: transferData(amount),
  };
}

function transaction(patch: Partial<DecodedTransaction> = {}): DecodedTransaction {
  const transfer = instruction(DEVICE, MAIN, ROOM);
  return {
    version: 'legacy',
    feePayer: DEVICE,
    signers: [{ address: DEVICE, writable: true, signed: false }],
    accounts: [
      { address: DEVICE, signer: true, writable: true, fromLookupTable: false },
      { address: MAIN, signer: false, writable: true, fromLookupTable: false },
      { address: SYSTEM_PROGRAM, signer: false, writable: false, fromLookupTable: false },
    ],
    instructions: [transfer],
    lookupTables: [],
    loadedAddresses: { writable: [], readonly: [] },
    lifetimeToken: 'blockhash',
    messageBytes: new Uint8Array(),
    wire: '',
    ...patch,
  };
}

function account(amount: bigint): AccountState {
  return {
    lamports: amount,
    programOwner: SYSTEM_PROGRAM,
    executable: false,
    dataLength: 0,
    token: null,
  };
}

function observed(deviceAfter: bigint | null, gain: bigint): ObservedChange {
  return {
    movements: [],
    fee: { payer: DEVICE, paidByUser: false, base: SWEEP_FEE, priority: 0n },
    deposits: {
      intoOwnAccounts: 0n,
      refundedFromOwnAccounts: 0n,
      openedForOthers: [],
      openedOwnAccounts: [],
    },
    authorityChanges: [],
    closedAccounts: [],
    wallet: { lamportsBefore: 1_000_000n, lamportsAfter: 1_000_000n + gain },
    accounts: [
      {
        address: DEVICE,
        before: account(BALANCE),
        after: deviceAfter === null ? null : account(deviceAfter),
        userControlled: false,
      },
    ],
  };
}

function held(svm: LiteSVM, address: Address): bigint {
  const accountAt = svm.getAccount(address);
  if (!accountAt.exists) return 0n;
  return accountAt.lamports;
}

describe('fee float sweep', () => {
  it('accepts one system transfer of the whole balance less the fee', () => {
    expect(checkSweepStatic(transaction(), DEVICE, MAIN, BALANCE)).toEqual({
      ok: true,
      amount: ROOM,
    });
  });

  it('refuses a transfer to another address', () => {
    const decoded = transaction({ instructions: [instruction(DEVICE, OTHER, ROOM)] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_destination',
    });
  });

  it('refuses a transfer from another address', () => {
    const decoded = transaction({ instructions: [instruction(OTHER, MAIN, ROOM)] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_destination',
    });
  });

  it('refuses a second instruction', () => {
    const transfer = instruction(DEVICE, MAIN, ROOM);
    const decoded = transaction({ instructions: [transfer, transfer] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_instruction',
    });
  });

  it('refuses an instruction that is not the system program', () => {
    const decoded = transaction({ instructions: [instruction(DEVICE, MAIN, ROOM, OTHER)] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_instruction',
    });
  });

  it('refuses a system instruction that is not a transfer', () => {
    const transfer = instruction(DEVICE, MAIN, ROOM);
    const decoded = transaction({
      instructions: [{ ...transfer, data: new Uint8Array(12) }],
    });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_instruction',
    });
  });

  it('refuses another signer', () => {
    const decoded = transaction({
      signers: [
        { address: DEVICE, writable: true, signed: false },
        { address: OTHER, writable: false, signed: false },
      ],
    });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'extra_signer',
    });
  });

  it('refuses a fee payer that is not the device key', () => {
    expect(checkSweepStatic(transaction({ feePayer: MAIN }), DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'fee_payer',
    });
  });

  it('refuses a signature that is already present', () => {
    const decoded = transaction({
      signers: [{ address: DEVICE, writable: true, signed: true }],
    });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'signature_present',
    });
  });

  it('refuses another writable account', () => {
    const decoded = transaction({
      accounts: [
        { address: DEVICE, signer: true, writable: true, fromLookupTable: false },
        { address: MAIN, signer: false, writable: true, fromLookupTable: false },
        { address: OTHER, signer: false, writable: true, fromLookupTable: false },
      ],
    });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_writable',
    });
  });

  it('refuses a writable account loaded from a lookup table', () => {
    const decoded = transaction({ loadedAddresses: { writable: [OTHER], readonly: [] } });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_writable',
    });
  });

  it('refuses an amount that leaves lamports behind', () => {
    const decoded = transaction({ instructions: [instruction(DEVICE, MAIN, ROOM - 1n)] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_remainder',
    });
  });

  it('refuses an amount that takes more than the balance', () => {
    const decoded = transaction({ instructions: [instruction(DEVICE, MAIN, BALANCE)] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, BALANCE)).toEqual({
      ok: false,
      code: 'sweep_overdraw',
    });
  });

  it('refuses a sweep that cannot pay the fee', () => {
    const decoded = transaction({ instructions: [instruction(DEVICE, MAIN, 0n)] });
    expect(checkSweepStatic(decoded, DEVICE, MAIN, SWEEP_FEE - 1n)).toEqual({
      ok: false,
      code: 'sweep_remainder',
    });
  });

  it('refuses a simulation that leaves lamports on the device key', () => {
    expect(judgeSweep(observed(1n, ROOM), DEVICE, ROOM)).toEqual({
      ok: false,
      code: 'sweep_remainder',
    });
  });

  it('refuses a simulation where the main wallet does not gain the transfer', () => {
    expect(judgeSweep(observed(0n, ROOM - 1n), DEVICE, ROOM)).toEqual({
      ok: false,
      code: 'sweep_gain',
    });
  });

  it('accepts a closed device account when the main wallet gained the transfer', () => {
    expect(judgeSweep(observed(null, ROOM), DEVICE, ROOM)).toEqual({ ok: true, amount: ROOM });
  });

  it('makes no permit when the simulation says the main wallet gets less', async () => {
    const svm = new LiteSVM();
    const device = await generateKeyPairSigner();
    const main = await generateKeyPairSigner();
    const balance = 10_000_000n;
    svm.airdrop(device.address, lamports(balance));
    svm.airdrop(main.address, lamports(1_000_000_000n));
    const honest = createLiteChain(svm);
    const short: typeof honest = {
      ...honest,
      simulateExact: async (input) => {
        const seen = await honest.simulateExact(input);
        if (!seen.ok) return seen;
        const { wallet } = seen.observed;
        const less = { ...wallet, lamportsAfter: wallet.lamportsAfter - 1n };
        return { ...seen, observed: { ...seen.observed, wallet: less } };
      },
    };
    const input = { device: device.address, main: main.address, balance, config: main.address };
    const gate = (chain: typeof honest) => gateSweep(input, { chain, now: () => 1_000_000 });
    expect((await gate(honest)).ok, honest.lastFailure()).toBe(true);
    expect(await gate(short)).toEqual({ ok: false, code: 'sweep_gain' });
  });

  it('lands the sweep and the main wallet gains the float less the fee', async () => {
    const svm = new LiteSVM();
    const device = await generateKeyPairSigner();
    const main = await generateKeyPairSigner();
    const balance = 10_000_000n;
    const room = balance - SWEEP_FEE;
    svm.airdrop(device.address, lamports(balance));
    svm.airdrop(main.address, lamports(1_000_000_000n));
    const mainBefore = held(svm, main.address);
    const chain = createLiteChain(svm);
    const gated = await gateSweep(
      { device: device.address, main: main.address, balance, config: main.address },
      { chain, now: () => 1_000_000 },
    );
    expect(gated.ok, chain.lastFailure()).toBe(true);
    if (!gated.ok) return;
    expect(gated.permit.summary.signer).toBe(device.address);
    const gained =
      gated.permit.summary.observed.wallet.lamportsAfter -
      gated.permit.summary.observed.wallet.lamportsBefore;
    expect(gained).toBe(room);
    expect(consumePermit(gated.permit, device.address)).toBe(true);
    const wire = unsignedWire(gated.permit);
    if (wire === null) throw new Error('unsigned');
    const signed = await signLikePrivy(wire, device.keyPair, device.address);
    const sent = await chain.sendTransaction(getBase64Decoder().decode(signed));
    expect(sent.ok, chain.lastFailure()).toBe(true);
    expect(held(svm, device.address)).toBe(0n);
    expect(held(svm, main.address) - mainBefore).toBe(room);
  });
});
