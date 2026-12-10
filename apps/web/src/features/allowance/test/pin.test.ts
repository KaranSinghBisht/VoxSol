import { getAddressEncoder, type Address } from '@solana/kit';
import { SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { SWIG_DEPLOY_SLOT, SWIG_PROGRAM_DATA, UPGRADEABLE_LOADER } from '../constants';
import { swigPin, type PinRead } from '../pin';
import { addressOf, rawAccount } from './helpers';

/**
 * The pin: the program account (loader-owned, executable, tag 2, pointing at
 * the program data) and the program data slice (loader-owned, not executable,
 * tag 3, the deployment slot). A pass returns the older context slot and the
 * source. Each condition removed in turn must fail.
 */

const addressEncoder = getAddressEncoder();
const SOURCE = 'https://solana-rpc.publicnode.com';

/** A 36-byte program account: tag u32 then the 32-byte program data address. */
function programAccount(pointer: Address = SWIG_PROGRAM_DATA, tag = 2): Uint8Array {
  const data = new Uint8Array(36);
  new DataView(data.buffer).setUint32(0, tag, true);
  data.set(addressEncoder.encode(pointer), 4);
  return data;
}

/** A 12-byte program data slice: tag u32 then the deployment slot u64. */
function programDataSlice(slot: bigint = SWIG_DEPLOY_SLOT, tag = 3): Uint8Array {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, tag, true);
  view.setBigUint64(4, slot, true);
  return data;
}

const program = rawAccount({
  programOwner: UPGRADEABLE_LOADER,
  executable: true,
  data: programAccount(),
});
const programData = rawAccount({
  programOwner: UPGRADEABLE_LOADER,
  executable: false,
  data: programDataSlice(),
});

interface PinStub {
  readonly fail?: 'program' | 'data';
  readonly programSlot?: bigint;
  readonly dataSlot?: bigint;
  readonly programSource?: string;
  readonly dataSource?: string;
}

/** A PinRead that answers with the given accounts, or throws when told to. */
function pinRead(
  programAnswer: RawAccount | null,
  programDataAnswer: RawAccount | null,
  options: PinStub = {},
): PinRead {
  return {
    program(address) {
      expect(address).toBe(SWIG_PROGRAM_ADDRESS);
      if (options.fail === 'program') return Promise.reject(new Error('read failed'));
      return Promise.resolve({
        account: programAnswer,
        contextSlot: options.programSlot ?? 40n,
        source: options.programSource ?? SOURCE,
      });
    },
    programData(address, dataSlice) {
      expect(address).toBe(SWIG_PROGRAM_DATA);
      expect(dataSlice).toEqual({ offset: 0, length: 12 });
      if (options.fail === 'data') return Promise.reject(new Error('read failed'));
      return Promise.resolve({
        account: programDataAnswer,
        contextSlot: options.dataSlot ?? 25n,
        source: options.dataSource ?? SOURCE,
      });
    },
  };
}

describe('swigPin', () => {
  it('passes the pinned program and returns the older slot and the source', async () => {
    expect(await swigPin(pinRead(program, programData))).toEqual({
      ok: true,
      slot: 25n,
      source: SOURCE,
    });
  });

  it('returns the older slot whichever read is behind', async () => {
    expect(
      await swigPin(pinRead(program, programData, { programSlot: 40n, dataSlot: 10n })),
    ).toEqual({ ok: true, slot: 10n, source: SOURCE });
    expect(
      await swigPin(pinRead(program, programData, { programSlot: 10n, dataSlot: 40n })),
    ).toEqual({ ok: true, slot: 10n, source: SOURCE });
    expect(
      await swigPin(pinRead(program, programData, { programSlot: 10n, dataSlot: 10n })),
    ).toEqual({ ok: true, slot: 10n, source: SOURCE });
  });

  it('is unavailable when the two reads came from different sources', async () => {
    expect(
      await swigPin(
        pinRead(program, programData, {
          programSource: 'https://one.example',
          dataSource: 'https://two.example',
        }),
      ),
    ).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('stays a mismatch when the bytes differ, even if the sources differ', async () => {
    const wrongTag = rawAccount({
      programOwner: UPGRADEABLE_LOADER,
      executable: false,
      data: programDataSlice(SWIG_DEPLOY_SLOT, 2),
    });
    expect(
      await swigPin(
        pinRead(program, wrongTag, {
          programSource: 'https://one.example',
          dataSource: 'https://two.example',
        }),
      ),
    ).toEqual({ ok: false, problem: 'pin_mismatch' });
  });

  it('is unavailable when a context slot is negative', async () => {
    expect(
      await swigPin(pinRead(program, programData, { programSlot: -1n, dataSlot: 10n })),
    ).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('is unavailable when a source is empty', async () => {
    expect(await swigPin(pinRead(program, programData, { programSource: '' }))).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });

  it.each([
    [
      'a program tag that is not 2',
      rawAccount({
        programOwner: UPGRADEABLE_LOADER,
        executable: true,
        data: programAccount(SWIG_PROGRAM_DATA, 1),
      }),
      programData,
    ],
    [
      'a program not owned by the loader',
      rawAccount({ programOwner: addressOf(9), executable: true, data: programAccount() }),
      programData,
    ],
    [
      'a program that is not executable',
      rawAccount({ programOwner: UPGRADEABLE_LOADER, executable: false, data: programAccount() }),
      programData,
    ],
    [
      'a program pointing at another data account',
      rawAccount({
        programOwner: UPGRADEABLE_LOADER,
        executable: true,
        data: programAccount(addressOf(7)),
      }),
      programData,
    ],
    [
      'a program account too short for its pointer',
      rawAccount({
        programOwner: UPGRADEABLE_LOADER,
        executable: true,
        data: programAccount().subarray(0, 35),
      }),
      programData,
    ],
    [
      'program data with tag 2',
      program,
      rawAccount({
        programOwner: UPGRADEABLE_LOADER,
        executable: false,
        data: programDataSlice(SWIG_DEPLOY_SLOT, 2),
      }),
    ],
    [
      'a deployment slot that differs',
      program,
      rawAccount({
        programOwner: UPGRADEABLE_LOADER,
        executable: false,
        data: programDataSlice(SWIG_DEPLOY_SLOT + 1n),
      }),
    ],
    [
      'program data not owned by the loader',
      program,
      rawAccount({ programOwner: addressOf(9), executable: false, data: programDataSlice() }),
    ],
    [
      'program data that is executable',
      program,
      rawAccount({ programOwner: UPGRADEABLE_LOADER, executable: true, data: programDataSlice() }),
    ],
    [
      'program data too short for its slot',
      program,
      rawAccount({
        programOwner: UPGRADEABLE_LOADER,
        executable: false,
        data: programDataSlice().subarray(0, 11),
      }),
    ],
  ])('is a mismatch on %s', async (_case, programAnswer, programDataAnswer) => {
    expect(await swigPin(pinRead(programAnswer, programDataAnswer))).toEqual({
      ok: false,
      problem: 'pin_mismatch',
    });
  });

  it('is a mismatch, not a throw, when account data is shorter than four bytes', async () => {
    const shortProgram = rawAccount({
      programOwner: UPGRADEABLE_LOADER,
      executable: true,
      data: new Uint8Array(3),
    });
    const shortData = rawAccount({
      programOwner: UPGRADEABLE_LOADER,
      executable: false,
      data: new Uint8Array(3),
    });
    await expect(swigPin(pinRead(shortProgram, programData))).resolves.toEqual({
      ok: false,
      problem: 'pin_mismatch',
    });
    await expect(swigPin(pinRead(program, shortData))).resolves.toEqual({
      ok: false,
      problem: 'pin_mismatch',
    });
  });

  it('is a mismatch when either account is absent', async () => {
    expect(await swigPin(pinRead(null, programData))).toEqual({
      ok: false,
      problem: 'pin_mismatch',
    });
    expect(await swigPin(pinRead(program, null))).toEqual({ ok: false, problem: 'pin_mismatch' });
  });

  it('is unavailable, never ok, when a read fails', async () => {
    expect(await swigPin(pinRead(null, null, { fail: 'program' }))).toEqual({
      ok: false,
      problem: 'unavailable',
    });
    expect(await swigPin(pinRead(program, null, { fail: 'data' }))).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });
});
