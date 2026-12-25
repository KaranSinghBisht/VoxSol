import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { FEE_CAP_LAMPORTS } from '../../limits/sol-reserve';
import {
  checkFunds,
  newWalletMinimumOf,
  readSendAccounts,
  type SendAccounts,
} from '../server/accounts';
import { ChainFault } from '../server/result';
import { bytesAddress, ONE_SOL } from './chain-fixtures';
import { makeWorld } from './server-world';

/** The Rent sysvar: lamports per byte, how many times over, and a byte nobody reads. */
function rent(perByte: bigint, times: number, length = 17): RawAccount {
  const data = new Uint8Array(length);
  const view = new DataView(data.buffer);
  if (length >= 8) view.setBigUint64(0, perByte, true);
  if (length >= 16) view.setFloat64(8, times, true);
  return { lamports: 1n, programOwner: bytesAddress(1), executable: false, data };
}

describe('newWalletMinimumOf', () => {
  it('works it out as the network does', () => {
    // Mainnet on 24 Dec 2026, and as it was for years before the network lowered it.
    expect(newWalletMinimumOf(rent(2_575n, 1))).toBe(329_600n);
    expect(newWalletMinimumOf(rent(3_480n, 2))).toBe(890_880n);
  });

  it('reads the account wherever its bytes sit', () => {
    const { data, ...rest } = rent(2_575n, 1);
    const within = new Uint8Array(40);
    within.set(data, 11);
    expect(newWalletMinimumOf({ ...rest, data: within.subarray(11, 28) })).toBe(329_600n);
  });

  it('says nothing of what it cannot read', () => {
    for (const odd of [null, undefined, rent(2_575n, 1, 15), rent(1n, NaN), rent(1n, Infinity)]) {
      expect(newWalletMinimumOf(odd)).toBeNull();
    }
    expect(newWalletMinimumOf(rent(2_575n, -1))).toBeNull();
  });
});

describe('checkFunds: SOL to an address nobody has used', () => {
  const accounts: SendAccounts = {
    solBalance: ONE_SOL,
    tokenBalance: null,
    recipientAccount: null,
    recipientTokenAccount: null,
    recipientTokenOwner: null,
    newWalletMinimum: 329_600n,
  };
  const used = { lamports: 1n, programOwner: bytesAddress(1), executable: false };

  it('takes what opens the account, and names the least that does', () => {
    const refused = { error: 'new_wallet_minimum', minSol: '0.0003296' };
    expect(checkFunds(accounts, 'SOL', 329_599n, 5_000n)).toEqual(refused);
    expect(checkFunds(accounts, 'SOL', 329_600n, 5_000n)).toBeNull();
  });

  it('asks nothing of an address in use, of a token, or when the node did not say', () => {
    const inUse = { ...accounts, recipientAccount: { ...used, data: new Uint8Array() } };
    expect(checkFunds(inUse, 'SOL', 1n, 5_000n)).toBeNull();
    expect(checkFunds({ ...accounts, tokenBalance: 1n }, 'USDC', 1n, 5_000n)).toBeNull();
    expect(checkFunds({ ...accounts, newWalletMinimum: null }, 'SOL', 1n, 5_000n)).toBeNull();
  });

  it('blames the fee, not the balance, for a fee over the ceiling', () => {
    expect(checkFunds(accounts, 'SOL', ONE_SOL / 2n, FEE_CAP_LAMPORTS)).toBeNull();
    const refused = { error: 'check_refused' };
    expect(checkFunds(accounts, 'SOL', ONE_SOL / 2n, FEE_CAP_LAMPORTS + 1n)).toEqual(refused);
  });
});

describe('readSendAccounts', () => {
  it('takes no answer that leaves an account out: a missing one would read as empty', async () => {
    const { chain, wallet, contact } = await makeWorld({ token: 'USDC' });
    const read = () => readSendAccounts(chain, wallet.address, contact.address, 'USDC');
    expect((await read()).tokenBalance).toBeGreaterThan(0n);
    const getAccounts = chain.observation.getAccounts.bind(chain.observation);
    chain.observation.getAccounts = async (addresses) => {
      const snapshot = await getAccounts(addresses);
      return { ...snapshot, accounts: snapshot.accounts.slice(0, -1) };
    };
    await expect(read()).rejects.toThrow(ChainFault);
  });
});
