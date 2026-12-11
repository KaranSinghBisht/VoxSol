import { createHash } from 'node:crypto';
import type { Address } from '@solana/kit';
import { findSwigAccounts, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { allowanceId, discoverAllowances } from '../discover';
import { addressOf, rawAccount, swigConfig, SYSTEM_PROGRAM, type TestRole } from './helpers';

/**
 * Finding allowance accounts from the main wallet alone: the id derivation
 * against one fixed SHA-256 vector (Node crypto, not the function under
 * test), every id from 0 through 255, the id stored in the account bytes,
 * the four kinds, and how a bad read differs from an empty scan.
 */

/**
 * SHA-256 of utf-8 "voxsol:allowance:v1", then 32 bytes of 0x01, then 0x00.
 * Computed with Node's crypto from those bytes, not by calling allowanceId.
 */
const ID_OF_REPEATED_BYTE_N0 = 'dd8fb94a670004854f8d11619ca4d25864c7b16da60c7c905607841e753bc516';

/** The config address discovery derives for `n`, from the library itself. */
async function derivedConfig(main: Address, n: number): Promise<Address> {
  return (await findSwigAccounts(await allowanceId(main, n))).config;
}

function rootRole(authority: Address): TestRole {
  return { id: 0, authority, actions: [{ kind: 'all' }] };
}

/** A Swig account whose header id is the id discovery derives for this index. */
async function owned(
  main: Address,
  n: number,
  roles: readonly TestRole[],
  rentClaimer?: Address,
): Promise<RawAccount> {
  const id = await allowanceId(main, n);
  return rawAccount({
    programOwner: SWIG_PROGRAM_ADDRESS,
    data: swigConfig(roles, { id, rentClaimer }),
  });
}

/** A read stub that answers per address and records what it was asked. */
function readStub(slot: bigint, answerFor: (config: Address) => RawAccount | null) {
  const asked: Address[][] = [];
  const read = (addresses: readonly Address[]) => {
    asked.push([...addresses]);
    return Promise.resolve({ slot, accounts: addresses.map((address) => answerFor(address)) });
  };
  return { read, asked };
}

describe('allowanceId', () => {
  it('matches one fixed SHA-256 vector for 32 bytes of 0x01 and n = 0', async () => {
    const id = await allowanceId(addressOf(1), 0);
    expect(Buffer.from(id).toString('hex')).toBe(ID_OF_REPEATED_BYTE_N0);
    expect(id).toHaveLength(32);
  });

  it('is stable for one main and n, and differs for another n or main', async () => {
    const main = addressOf(1);
    const first = await allowanceId(main, 0);
    expect(await allowanceId(main, 0)).toEqual(first);
    expect(await allowanceId(main, 1)).not.toEqual(first);
    expect(await allowanceId(addressOf(2), 0)).not.toEqual(first);
  });

  it('is the hash Node computes for the same domain, address bytes and n', () => {
    const domain = Buffer.from('voxsol:allowance:v1', 'utf8');
    const seed = Buffer.concat([domain, Buffer.alloc(32, 1), Buffer.from([0])]);
    expect(createHash('sha256').update(seed).digest('hex')).toBe(ID_OF_REPEATED_BYTE_N0);
  });

  it('refuses an index that is not a single byte', async () => {
    await expect(allowanceId(addressOf(1), 256)).rejects.toThrow(RangeError);
    await expect(allowanceId(addressOf(1), -1)).rejects.toThrow(RangeError);
    await expect(allowanceId(addressOf(1), 1.5)).rejects.toThrow(RangeError);
  });
});

describe('discoverAllowances: the four kinds', () => {
  it('reads twenty ids at a time and stops after twenty absents in a row', async () => {
    const main = addressOf(1);
    const config0 = await derivedConfig(main, 0);
    const config25 = await derivedConfig(main, 25);
    const later = await owned(main, 25, [rootRole(main)]);
    const { read, asked } = readStub(100n, (address) => (address === config25 ? later : null));
    const result = await discoverAllowances(main, read);
    expect(asked.map((batch) => batch.length)).toEqual([20]);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts).toHaveLength(20);
    expect(result.accounts[0]).toEqual({ kind: 'absent', n: 0, config: config0 });
    expect(result.accounts.some((account) => account.config === config25)).toBe(false);
    expect(result.nextAbsent).toEqual({ n: 0, config: config0 });
  });

  it('keeps reading while fewer than twenty ids in a row are absent', async () => {
    const main = addressOf(1);
    const config0 = await derivedConfig(main, 0);
    const config20 = await derivedConfig(main, 20);
    const early = await owned(main, 0, [rootRole(main)]);
    const later = await owned(main, 20, [rootRole(main)]);
    const { read, asked } = readStub(100n, (address) => {
      if (address === config0) return early;
      if (address === config20) return later;
      return null;
    });
    const result = await discoverAllowances(main, read);
    expect(asked.map((batch) => batch.length)).toEqual([20, 20, 20]);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(
      result.accounts.filter((account) => account.kind === 'ours').map((account) => account.n),
    ).toEqual([0, 20]);
    expect(result.nextAbsent).toEqual({ n: 1, config: await derivedConfig(main, 1) });
  });

  it('classifies a Swig account rooted in the wallet with roles as ours', async () => {
    const main = addressOf(1);
    const device = addressOf(2);
    const config = await derivedConfig(main, 0);
    const account = await owned(main, 0, [
      rootRole(main),
      { id: 1, authority: device, actions: [{ kind: 'program', programId: addressOf(3) }] },
    ]);
    expect(Buffer.from(account.data.subarray(2, 34))).toEqual(
      Buffer.from(await allowanceId(main, 0)),
    );
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    const result = await discoverAllowances(main, read);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts[0]).toMatchObject({
      kind: 'ours',
      n: 0,
      config,
      hasRoles: true,
      rentClaimer: null,
    });
    expect(result.accounts.filter((entry) => entry.kind === 'ours')).toHaveLength(1);
  });

  it('exposes a rent claimer that is not the main wallet', async () => {
    const main = addressOf(1);
    const claimer = addressOf(9);
    const config = await derivedConfig(main, 0);
    const account = await owned(main, 0, [rootRole(main)], claimer);
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    const result = await discoverAllowances(main, read);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(claimer).not.toBe(main);
    expect(claimer).not.toBe(config);
    expect(result.accounts[0]).toMatchObject({
      kind: 'ours',
      n: 0,
      config,
      hasRoles: false,
      rentClaimer: claimer,
    });
  });

  it('classifies Swig-owned bytes readAllowance rejects as unreadable', async () => {
    const main = addressOf(1);
    const config = await derivedConfig(main, 0);
    const account = rawAccount({
      programOwner: SWIG_PROGRAM_ADDRESS,
      data: new Uint8Array([0, 0, 0, 0]),
    });
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    const result = await discoverAllowances(main, read);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts[0]).toMatchObject({ kind: 'unreadable', n: 0, config });
  });

  it('classifies system-owned Swig bytes with this id and root as foreign', async () => {
    const main = addressOf(1);
    const config = await derivedConfig(main, 0);
    const account = rawAccount({
      programOwner: SYSTEM_PROGRAM,
      data: swigConfig([rootRole(main)], { id: await allowanceId(main, 0) }),
    });
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    const result = await discoverAllowances(main, read);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts[0]).toMatchObject({ kind: 'foreign', n: 0, config });
  });

  it('classifies a readable Swig account with a different root as foreign', async () => {
    const main = addressOf(1);
    const config = await derivedConfig(main, 0);
    const account = await owned(main, 0, [rootRole(addressOf(2))]);
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    const result = await discoverAllowances(main, read);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts[0]).toMatchObject({ kind: 'foreign', n: 0, config });
  });

  it('is unavailable when two rows of real fixtures are swapped', async () => {
    const main = addressOf(1);
    const config0 = await derivedConfig(main, 0);
    const config1 = await derivedConfig(main, 1);
    const row0 = await owned(main, 0, [rootRole(main)]);
    const row1 = await owned(main, 1, [rootRole(main)]);
    const { read } = readStub(100n, (address) => {
      if (address === config0) return row1;
      if (address === config1) return row0;
      return null;
    });
    expect(await discoverAllowances(main, read)).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('is unavailable, not foreign, when the id and the root are both wrong', async () => {
    const main = addressOf(1);
    const config = await derivedConfig(main, 0);
    const account = rawAccount({
      programOwner: SWIG_PROGRAM_ADDRESS,
      data: swigConfig([rootRole(addressOf(2))], { id: await allowanceId(main, 1) }),
    });
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    expect(await discoverAllowances(main, read)).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('returns ours for the rooted accounts and leaves the other kinds beside them', async () => {
    const main = addressOf(1);
    const configs = await Promise.all([0, 1, 2, 3, 4].map((n) => derivedConfig(main, n)));
    const at = (n: number): Address => {
      const config = configs[n];
      if (config === undefined) throw new Error('batch');
      return config;
    };
    const byAddress = new Map<Address, RawAccount>([
      [at(0), await owned(main, 0, [rootRole(main)])],
      [
        at(1),
        await owned(main, 1, [
          rootRole(main),
          { id: 1, authority: addressOf(4), actions: [{ kind: 'all' }] },
        ]),
      ],
      [at(2), rawAccount({ programOwner: SWIG_PROGRAM_ADDRESS, data: new Uint8Array(4) })],
      [at(3), rawAccount({ programOwner: SYSTEM_PROGRAM, data: new Uint8Array() })],
      [at(4), await owned(main, 4, [rootRole(addressOf(9))])],
    ]);
    const { read } = readStub(100n, (address) => byAddress.get(address) ?? null);
    const result = await discoverAllowances(main, read);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts.map((account) => account.kind).slice(0, 6)).toEqual([
      'ours',
      'ours',
      'unreadable',
      'foreign',
      'foreign',
      'absent',
    ]);
    expect(
      result.accounts.filter((account) => account.kind === 'ours').map((account) => account.n),
    ).toEqual([0, 1]);
    expect(result.nextAbsent).toEqual({ n: 5, config: await derivedConfig(main, 5) });
  });
});

describe('discoverAllowances: the scan', () => {
  it('returns every account with nextAbsent null when all 256 ids are present', async () => {
    const main = addressOf(1);
    const byAddress = new Map<Address, RawAccount>();
    for (let n = 0; n < 256; n += 1) {
      byAddress.set(await derivedConfig(main, n), await owned(main, n, [rootRole(main)]));
    }
    const asked: number[] = [];
    const read = (addresses: readonly Address[]) => {
      asked.push(addresses.length);
      return Promise.resolve({
        slot: 100n,
        accounts: addresses.map((address) => byAddress.get(address) ?? null),
      });
    };
    const result = await discoverAllowances(main, read);
    expect(asked).toEqual([20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 16]);
    if (!result.ok) throw new Error('expected a successful scan');
    expect(result.accounts).toHaveLength(256);
    expect(result.accounts.every((account) => account.kind === 'ours')).toBe(true);
    expect(result.nextAbsent).toBeNull();
  });

  it('is unavailable, not an empty scan, when the read throws', async () => {
    const read = (): Promise<never> => Promise.reject(new Error('down'));
    expect(await discoverAllowances(addressOf(1), read)).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });

  it('is unavailable when the read answers more accounts than it was asked', async () => {
    const read = (addresses: readonly Address[]) =>
      Promise.resolve({ slot: 100n, accounts: [...addresses.map(() => null), null] });
    expect(await discoverAllowances(addressOf(1), read)).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });

  it('is unavailable, not an empty scan, when the slot is negative', async () => {
    const read = (addresses: readonly Address[]) =>
      Promise.resolve({ slot: -1n, accounts: addresses.map(() => null) });
    expect(await discoverAllowances(addressOf(1), read)).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });

  it('is unavailable when an answer element is not an account', async () => {
    const read = (addresses: readonly Address[]) => {
      const accounts = addresses.map(() => null) as (RawAccount | null)[];
      accounts[3] = { programOwner: SWIG_PROGRAM_ADDRESS } as RawAccount;
      return Promise.resolve({ slot: 100n, accounts });
    };
    expect(await discoverAllowances(addressOf(1), read)).toEqual({
      ok: false,
      problem: 'unavailable',
    });
  });

  it('is unavailable when executable is not a boolean', async () => {
    const main = addressOf(1);
    const config = await derivedConfig(main, 0);
    const account = {
      ...(await owned(main, 0, [rootRole(main)])),
      executable: 'false' as unknown as boolean,
    };
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    expect(await discoverAllowances(main, read)).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('is unavailable when an account reports negative lamports', async () => {
    const main = addressOf(1);
    const config = await derivedConfig(main, 0);
    const account = { ...(await owned(main, 0, [rootRole(main)])), lamports: -1n };
    const { read } = readStub(100n, (address) => (address === config ? account : null));
    expect(await discoverAllowances(main, read)).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('does not open IndexedDB or a preset store', async () => {
    let opened = false;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        opened = true;
        return undefined;
      },
    });
    try {
      const { read } = readStub(100n, () => null);
      const result = await discoverAllowances(addressOf(1), read);
      expect(result.ok).toBe(true);
      expect(opened).toBe(false);
    } finally {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'indexedDB');
      else Object.defineProperty(globalThis, 'indexedDB', descriptor);
    }
  });
});
