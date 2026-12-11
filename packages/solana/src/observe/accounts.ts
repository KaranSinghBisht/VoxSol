import { getAddressDecoder, type Address } from '@solana/kit';
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../programs';

/** An account as an RPC returns it: lamports, the program that owns it, and its raw data. */
export interface RawAccount {
  readonly lamports: bigint;
  readonly programOwner: Address;
  readonly executable: boolean;
  readonly data: Uint8Array;
}

/** The fields of an SPL token account the check reads. */
export interface TokenAccountState {
  readonly mint: Address;
  /** The wallet that owns the tokens (not the program that owns the account). */
  readonly owner: Address;
  readonly amount: bigint;
  readonly delegate: Address | null;
  readonly delegatedAmount: bigint;
  /** A wrapped SOL account: its lamports beyond the rent reserve are its token amount. */
  readonly isNative: boolean;
  readonly closeAuthority: Address | null;
  /** Token-2022 extension bytes after the base layout; empty for the classic program. */
  readonly extensions: Uint8Array;
}

/** An account's state as the check sees it. */
export interface AccountState {
  readonly lamports: bigint;
  readonly programOwner: Address;
  readonly executable: boolean;
  readonly dataLength: number;
  /** The token account it holds, or null if it is not an initialized token account. */
  readonly token: TokenAccountState | null;
}

/** The base token account layout: 165 bytes in both token programs. */
const TOKEN_ACCOUNT_LENGTH = 165;
/** Token-2022 marks an account (not a mint) with this byte right after the base layout. */
const ACCOUNT_TYPE_ACCOUNT = 2;
const STATE_UNINITIALIZED = 0;

const addressDecoder = getAddressDecoder();

function addressAt(data: Uint8Array, offset: number): Address {
  return addressDecoder.decode(data.subarray(offset, offset + 32));
}

/** A COption tag: 0 is None, 1 is Some. Anything else means the data is not a token account. */
function optionTag(view: DataView, offset: number): boolean | null {
  const tag = view.getUint32(offset, true);
  if (tag === 0) return false;
  return tag === 1 ? true : null;
}

function isTokenProgram(program: Address): boolean {
  return program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM;
}

function hasTokenAccountLayout(raw: RawAccount): boolean {
  if (!isTokenProgram(raw.programOwner) || raw.data.length < TOKEN_ACCOUNT_LENGTH) return false;
  if (raw.data.length === TOKEN_ACCOUNT_LENGTH) return true;
  return raw.programOwner === TOKEN_2022_PROGRAM && raw.data[165] === ACCOUNT_TYPE_ACCOUNT;
}

/**
 * Parses an SPL token account (classic or Token-2022): mint, owner, amount,
 * delegate, state, native flag, delegated amount, close authority. Returns
 * null for anything else, including an uninitialized account.
 */
export function parseTokenAccount(raw: RawAccount): TokenAccountState | null {
  if (!hasTokenAccountLayout(raw)) return null;
  const { data } = raw;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const hasDelegate = optionTag(view, 72);
  const native = optionTag(view, 109);
  const hasCloseAuthority = optionTag(view, 129);
  if (hasDelegate === null || native === null || hasCloseAuthority === null) return null;
  if (data[108] === STATE_UNINITIALIZED) return null;
  return {
    mint: addressAt(data, 0),
    owner: addressAt(data, 32),
    amount: view.getBigUint64(64, true),
    delegate: hasDelegate ? addressAt(data, 76) : null,
    isNative: native,
    delegatedAmount: view.getBigUint64(121, true),
    closeAuthority: hasCloseAuthority ? addressAt(data, 133) : null,
    extensions: data.slice(TOKEN_ACCOUNT_LENGTH),
  };
}

/**
 * The state of an account, or null when it does not exist. An account with
 * no lamports does not exist: the runtime removes it at the end of the
 * transaction, so a closed account may come back either way.
 */
export function accountState(raw: RawAccount | null): AccountState | null {
  if (raw === null || raw.lamports === 0n) return null;
  return {
    lamports: raw.lamports,
    programOwner: raw.programOwner,
    executable: raw.executable,
    dataLength: raw.data.length,
    token: parseTokenAccount(raw),
  };
}

/** A plain wallet: owned by the System program, with no data, not a program. */
export function isPlainWallet(state: AccountState): boolean {
  return state.programOwner === SYSTEM_PROGRAM && state.dataLength === 0 && !state.executable;
}

/**
 * No token account has been opened at this address yet: nothing is there, or
 * only lamports. Anyone can work out a wallet's token addresses and send
 * lamports to one before it is opened, for less than a thousandth of a SOL,
 * and the token program then opens it all the same. Lamports alone must
 * never read as an account that was there before, that changed hands, or
 * that closed: that would let a stranger block someone's swaps and sends.
 */
export function isUnopened(state: AccountState | null): boolean {
  return state === null || isPlainWallet(state);
}
