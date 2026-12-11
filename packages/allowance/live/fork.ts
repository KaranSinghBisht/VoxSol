// A copy of the parts of mainnet a route touches, in LiteSVM: its programs
// as deployed, its pools, vaults and lookup tables, and the clock, all read
// in one go. Whatever LiteSVM already holds is left alone, so the allowance
// and its balances stay the test's own.

import { address, getAddressDecoder, lamports, type Address } from '@solana/kit';
import { Clock, type LiteSVM } from 'litesvm';

import { JUPITER_PROGRAM_ADDRESS } from '../src';
import { readAccounts, type MainnetAccount } from './mainnet';

const UPGRADEABLE_LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
const CLOCK = address('SysvarC1ock11111111111111111111111111111111');
/** A program account: a u32 tag, then the address of its program data. */
const PROGRAM_DATA_AT = 4;
/** Program data: a u32 tag, a u64 slot and an optional authority, then the program. */
const PROGRAM_AT = 45;

/** Programs read so far: each is megabytes, and takes longer than a quote stays good. */
const programs = new Map<Address, Uint8Array>();

async function readProgram(at: Address, account: MainnetAccount): Promise<void> {
  if (account.owner !== UPGRADEABLE_LOADER) {
    programs.set(at, account.data);
    return;
  }
  const data = getAddressDecoder().decode(account.data.subarray(PROGRAM_DATA_AT));
  const [found] = await readAccounts([data]);
  if (!found) throw new Error(`no program data for ${at}`);
  programs.set(at, found.data.subarray(PROGRAM_AT));
}

function setClock(svm: LiteSVM, clock: MainnetAccount): void {
  const view = new DataView(clock.data.buffer, clock.data.byteOffset);
  const u64 = (at: number) => view.getBigUint64(at, true);
  const i64 = (at: number) => view.getBigInt64(at, true);
  svm.setClock(new Clock(u64(0), i64(8), u64(16), u64(24), i64(32)));
}

function place(svm: LiteSVM, at: Address, account: MainnetAccount): void {
  svm.setAccount({
    address: at,
    programAddress: address(account.owner),
    data: account.data,
    executable: false,
    lamports: lamports(account.lamports),
    space: BigInt(account.data.length),
  });
}

/**
 * Copies these accounts and the clock from mainnet. False, with nothing
 * copied, when a program had to be read first: that takes seconds, so the
 * quote is old by then and the caller asks for another.
 */
export async function copyFromMainnet(svm: LiteSVM, wanted: readonly Address[]): Promise<boolean> {
  // LiteSVM holds a stand-in at Jupiter's address: the real one takes its place.
  const absent = [...new Set(wanted)].filter(
    (at) => at === JUPITER_PROGRAM_ADDRESS || !svm.getAccount(at).exists,
  );
  const [clock, ...found] = await readAccounts([CLOCK, ...absent]);
  if (!clock) throw new Error('no clock');
  const copies = absent.flatMap((at, index) => {
    const account = found[index];
    return account ? [{ at, account }] : [];
  });
  const unread = copies.filter(({ at, account }) => account.executable && !programs.has(at));
  for (const { at, account } of unread) await readProgram(at, account);
  if (unread.length > 0) return false;
  for (const { at, account } of copies) {
    const program = programs.get(at);
    if (program === undefined) place(svm, at, account);
    else svm.addProgram(at, program);
  }
  setClock(svm, clock);
  return true;
}
