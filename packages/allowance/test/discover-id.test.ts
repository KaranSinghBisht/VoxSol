import { generateKeyPairSigner, lamports, type Address } from '@solana/kit';
import { getCreateSwigInstruction, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import { createSvm, expectOk, makeAllowance, send } from './harness/testing';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { allowanceId, discoverAllowances, type DiscoveryRead } from '../src';

function rawOf(owner: Address, data: Uint8Array): RawAccount {
  return { lamports: 1n, programOwner: owner, executable: false, data };
}

function readOf(accounts: readonly (RawAccount | null)[]): DiscoveryRead {
  return (addresses) =>
    Promise.resolve({ slot: 3n, accounts: addresses.map((_, index) => accounts[index] ?? null) });
}

describe('discoverAllowances', () => {
  it('stops after twenty missing ids', async () => {
    let calls = 0;
    const read: DiscoveryRead = (addresses) => {
      calls += 1;
      expect(addresses).toHaveLength(20);
      return Promise.resolve({ slot: 1n, accounts: addresses.map(() => null) });
    };
    const session = (await generateKeyPairSigner()).address;
    const found = await discoverAllowances(session, read);
    expect(calls).toBe(1);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.accounts).toHaveLength(20);
    expect(found.accounts.every((account) => account.kind === 'absent')).toBe(true);
  });

  it('looks no further than `maxIds`, even with an allowance among them', async () => {
    const asked: number[] = [];
    const read: DiscoveryRead = (addresses) => {
      asked.push(addresses.length);
      const first = asked.length === 1 ? rawOf(SYSTEM_PROGRAM, new Uint8Array(8)) : null;
      return Promise.resolve({
        slot: 1n,
        accounts: addresses.map((_, index) => (index === 0 ? first : null)),
      });
    };
    const session = (await generateKeyPairSigner()).address;
    const capped = await discoverAllowances(session, read, 20);
    expect(asked).toEqual([20]);
    expect(capped.ok && capped.accounts.length).toBe(20);

    asked.length = 0;
    const short = await discoverAllowances(session, read, 5);
    expect(asked).toEqual([5]);
    expect(short.ok && short.accounts.length).toBe(5);

    // Without a limit, one account among the first twenty keeps the scan going.
    asked.length = 0;
    await discoverAllowances(session, read);
    expect(asked).toEqual([20, 20]);
  });

  it.each([0, -1, 257, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses to look at %s ids',
    async (maxIds) => {
      const session = (await generateKeyPairSigner()).address;
      await expect(discoverAllowances(session, readOf([]), maxIds)).rejects.toThrow(RangeError);
    },
  );

  it('is unavailable when a read is short', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await discoverAllowances(session, () =>
      Promise.resolve({ slot: 1n, accounts: [] }),
    );
    expect(found).toEqual({ ok: false, problem: 'unavailable' });
  });

  it('marks a system-owned account foreign and a short Swig account unreadable', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await discoverAllowances(
      session,
      readOf([
        rawOf(SYSTEM_PROGRAM, new Uint8Array(8)),
        rawOf(SWIG_PROGRAM_ADDRESS, new Uint8Array(4)),
      ]),
    );
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.accounts[0]?.kind).toBe('foreign');
    expect(found.accounts[1]?.kind).toBe('unreadable');
  });

  it('calls an account ours only when the stored id is the one derived for this wallet', async () => {
    const main = await generateKeyPairSigner();
    const svm = createSvm();
    svm.airdrop(main.address, lamports(1_000_000_000n));
    const created = await getCreateSwigInstruction({
      payer: main,
      id: await allowanceId(main.address, 0),
      root: main.address,
    });
    expectOk(await send(svm, main, [created.instruction]));
    const found = await discoverAllowances(main.address, (addresses) =>
      Promise.resolve({
        slot: 4n,
        accounts: addresses.map((address) => {
          const account = svm.getAccount(address);
          if (!account.exists) return null;
          return {
            lamports: account.lamports,
            programOwner: account.programAddress,
            executable: account.executable,
            data: Uint8Array.from(account.data),
          };
        }),
      }),
    );
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const ours = found.accounts.filter((account) => account.kind === 'ours');
    expect(ours.map((account) => account.n)).toEqual([0]);
  });

  it('is foreign when the root is another wallet', async () => {
    const main = await generateKeyPairSigner();
    const other = await generateKeyPairSigner();
    const svm = createSvm();
    svm.airdrop(other.address, lamports(1_000_000_000n));
    const created = await getCreateSwigInstruction({
      payer: other,
      id: await allowanceId(main.address, 0),
      root: other.address,
    });
    expectOk(await send(svm, other, [created.instruction]));
    const account = svm.getAccount(created.accounts.config);
    expect(account.exists).toBe(true);
    if (!account.exists) return;
    const bytes = Uint8Array.from(account.data);
    const found = await discoverAllowances(main.address, (addresses) =>
      Promise.resolve({
        slot: 3n,
        accounts: addresses.map((address) =>
          address === created.accounts.config
            ? {
                lamports: account.lamports,
                programOwner: account.programAddress,
                executable: account.executable,
                data: bytes,
              }
            : null,
        ),
      }),
    );
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.accounts[0]?.kind).toBe('foreign');
  });

  it('is unavailable when the stored id is not the derived id', async () => {
    const allowance = await makeAllowance();
    const account = allowance.svm.getAccount(allowance.swig.config);
    expect(account.exists).toBe(true);
    if (!account.exists) return;
    const bytes = Uint8Array.from(account.data);
    const found = await discoverAllowances(allowance.main.address, (addresses) =>
      Promise.resolve({
        slot: 1n,
        accounts: addresses.map(() => ({
          lamports: account.lamports,
          programOwner: account.programAddress,
          executable: account.executable,
          data: bytes,
        })),
      }),
    );
    expect(found).toEqual({ ok: false, problem: 'unavailable' });
  });

  it.each([0, 15, 31])('is unavailable when byte %i of the stored id is wrong', async (byte) => {
    const main = await generateKeyPairSigner();
    const svm = createSvm();
    svm.airdrop(main.address, lamports(1_000_000_000n));
    const id = await allowanceId(main.address, 0);
    const created = await getCreateSwigInstruction({ payer: main, id, root: main.address });
    expectOk(await send(svm, main, [created.instruction]));
    const account = svm.getAccount(created.accounts.config);
    if (!account.exists) throw new Error('The allowance was not made.');
    const right = Uint8Array.from(account.data);
    const scan = (data: Uint8Array) =>
      discoverAllowances(main.address, readOf([rawOf(account.programAddress, data)]), 1);

    const found = await scan(right);
    expect(found.ok && found.accounts.map((item) => item.kind)).toEqual(['ours']);
    // The id starts at the account's third byte.
    const wrong = Uint8Array.from(right, (value, index) =>
      index === 2 + byte ? value ^ 1 : value,
    );
    expect(await scan(wrong)).toEqual({ ok: false, problem: 'unavailable' });
  });
});
