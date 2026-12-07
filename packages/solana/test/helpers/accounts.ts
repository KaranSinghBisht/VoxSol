import { AccountState, getMintEncoder, getTokenEncoder } from '@solana-program/token';
import type { Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import type { Valuation } from '@voxsol/spoken-preview';
import type { RawAccount } from '../../src/observe/index';
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../src/programs';

/**
 * Rent for a 165-byte token account: mainnet's
 * getMinimumBalanceForRentExemption(165) in December 2026, and LiteSVM's.
 */
export const TOKEN_ACCOUNT_RENT = 1_488_440n;
export const SOL_MINT = TOKENS.SOL.mint as Address;
export const USDC_MINT = TOKENS.USDC.mint as Address;
export const USDT_MINT = TOKENS.USDT.mint as Address;
export const ONE_SOL = 1_000_000_000n;

/** Illustrative rupee prices for previews in tests: SOL at ₹7,000, the stablecoins at ₹90. */
export function usdcPrice(mint: Address, baseUnits: bigint): Valuation {
  const [decimals, rupees] = mint === SOL_MINT ? [9, 7_000] : [6, 90];
  return { amount: (Number(baseUnits) / 10 ** decimals) * rupees, currency: 'INR' };
}

/** A plain wallet holding `lamports`. */
export function walletAccount(lamports: bigint): RawAccount {
  return { lamports, programOwner: SYSTEM_PROGRAM, executable: false, data: new Uint8Array() };
}

export interface TokenFields {
  readonly mint: Address;
  readonly owner: Address;
  readonly amount: bigint;
  readonly lamports?: bigint;
  readonly delegate?: Address | null;
  readonly delegatedAmount?: bigint;
  readonly closeAuthority?: Address | null;
  readonly program?: Address;
}

/** Token account bytes, encoded by the official Token client. */
export function tokenData(fields: TokenFields): Uint8Array {
  const isNative = fields.mint === SOL_MINT ? TOKEN_ACCOUNT_RENT : null;
  return Uint8Array.from(
    getTokenEncoder().encode({
      mint: fields.mint,
      owner: fields.owner,
      amount: fields.amount,
      delegate: fields.delegate ?? null,
      state: AccountState.Initialized,
      isNative,
      delegatedAmount: fields.delegatedAmount ?? 0n,
      closeAuthority: fields.closeAuthority ?? null,
    }),
  );
}

/** A token account; a wrapped SOL one holds its amount on top of its rent. */
export function tokenAccount(fields: TokenFields): RawAccount {
  const wrapped = fields.mint === SOL_MINT ? fields.amount : 0n;
  return {
    lamports: fields.lamports ?? TOKEN_ACCOUNT_RENT + wrapped,
    programOwner: fields.program ?? TOKEN_PROGRAM,
    executable: false,
    data: tokenData(fields),
  };
}

/** A Token-2022 account with one byte of extension data after the account type. */
export function token2022Account(fields: TokenFields, extension: number): RawAccount {
  return {
    lamports: fields.lamports ?? TOKEN_ACCOUNT_RENT,
    programOwner: TOKEN_2022_PROGRAM,
    executable: false,
    data: Uint8Array.from([...tokenData(fields), 2, extension]),
  };
}

/** Mint bytes for a registry token, so LiteSVM's Token program accepts it. */
export function mintData(decimals: number, authority: Address): Uint8Array {
  return Uint8Array.from(
    getMintEncoder().encode({
      mintAuthority: authority,
      supply: 1_000_000_000_000n,
      decimals,
      isInitialized: true,
      freezeAuthority: null,
    }),
  );
}
