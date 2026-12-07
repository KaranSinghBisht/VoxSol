// Mints and token accounts written straight into LiteSVM, at the real
// mainnet mint addresses, so the role configurations in the tests are the
// ones production would use. Nothing here talks to a network.

import { address, lamports, none, some, type Address } from '@solana/kit';
import {
  AccountState,
  findAssociatedTokenPda,
  getMintEncoder,
  getMintSize,
  getTokenDecoder,
  getTokenEncoder,
  getTokenSize,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import type { LiteSVM } from 'litesvm';

export const USDC = address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
export const USDT = address('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB');
export const WSOL = address('So11111111111111111111111111111111111111112');
/** A fourth token the roles have no limit for (BONK's mint). */
export const OTHER = address('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');

const MINT_AUTHORITY = address('11111111111111111111111111111112');

export function setMint(svm: LiteSVM, mint: Address, decimals: number): void {
  const data = getMintEncoder().encode({
    mintAuthority: some(MINT_AUTHORITY),
    supply: 1n << 60n,
    decimals,
    isInitialized: true,
    freezeAuthority: none(),
  });
  writeAccount(svm, mint, TOKEN_PROGRAM_ADDRESS, new Uint8Array(data), getMintSize());
}

export function setAllMints(svm: LiteSVM): void {
  setMint(svm, USDC, 6);
  setMint(svm, USDT, 6);
  setMint(svm, WSOL, 9);
  setMint(svm, OTHER, 5);
}

/** Writes an initialized token account. For wrapped SOL the lamports back the amount. */
export function setTokenAccount(
  svm: LiteSVM,
  at: Address,
  mint: Address,
  owner: Address,
  amount: bigint,
): void {
  const reserve = svm.minimumBalanceForRentExemption(BigInt(getTokenSize()));
  const native = mint === WSOL;
  const data = getTokenEncoder().encode({
    mint,
    owner,
    amount,
    delegate: none(),
    state: AccountState.Initialized,
    isNative: native ? some(reserve) : none(),
    delegatedAmount: 0n,
    closeAuthority: none(),
  });
  svm.setAccount({
    address: at,
    programAddress: TOKEN_PROGRAM_ADDRESS,
    data: new Uint8Array(data),
    executable: false,
    lamports: lamports(native ? reserve + amount : reserve),
    space: BigInt(getTokenSize()),
  });
}

export async function ata(owner: Address, mint: Address): Promise<Address> {
  const [found] = await findAssociatedTokenPda({
    owner,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return found;
}

/** Creates the owner's associated account for the mint, holding `amount`. */
export async function fundAta(
  svm: LiteSVM,
  owner: Address,
  mint: Address,
  amount: bigint,
): Promise<Address> {
  const at = await ata(owner, mint);
  setTokenAccount(svm, at, mint, owner, amount);
  return at;
}

export function tokenBalance(svm: LiteSVM, at: Address): bigint {
  const account = svm.getAccount(at);
  if (!account.exists || account.data.length === 0) {
    return 0n;
  }
  return getTokenDecoder().decode(account.data).amount;
}

export function lamportsOf(svm: LiteSVM, at: Address): bigint {
  return svm.getBalance(at) ?? 0n;
}

function writeAccount(
  svm: LiteSVM,
  at: Address,
  owner: Address,
  data: Uint8Array,
  space: number,
): void {
  svm.setAccount({
    address: at,
    programAddress: owner,
    data,
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(space))),
    space: BigInt(space),
  });
}
