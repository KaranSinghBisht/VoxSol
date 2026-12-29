import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  isAddress,
  isBlockhash,
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
} from '@solana/kit';
import { U64_MAX } from '@voxsol/intents/base-units';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import * as z from 'zod';
import { LAMPORTS_PER_SIGNATURE } from '../observe/observe';
import type { RawAccount } from '../observe/accounts';
import { associatedTokenAddress, mintOf } from '../derive';
import { passes, refuse, type Checked } from '../refusal';
import { checkRecipient } from './recipient';

/**
 * Compute units each send asks for. LiteSVM 1.6.3, running the real
 * programs, measured 450 for a SOL transfer and 16,930 for a token transfer
 * that opens the recipient's account (7 Dec 2026); the limits leave room for
 * program versions that cost more. The limit sets the priority fee, so it
 * stays small.
 */
export const SOL_TRANSFER_UNITS = 1_000;
export const TOKEN_TRANSFER_UNITS = 60_000;

/** The most a builder accepts per compute unit: 0.01 lamports. The approval's fee cap still decides. */
const MAX_UNIT_PRICE = 10_000n;

/** What a send needs from the caller. Amounts are base units. */
export interface SendRequest {
  readonly wallet: Address;
  /** The contact's address, from the user's signed address book. */
  readonly recipient: Address;
  /** What the chain says the recipient is (getAccountInfo, base64), or null if nothing is there. */
  readonly recipientAccount: RawAccount | null;
  readonly amount: bigint;
  /** A recent blockhash the caller fetched, and the last block height it is valid at. */
  readonly lifetime: { readonly blockhash: string; readonly lastValidBlockHeight: bigint };
  /** Micro-lamports per compute unit, for the priority fee. */
  readonly computeUnitPrice: bigint;
}

/** An unsigned transaction, and the most its network fee can be. */
export interface BuiltSend {
  readonly wire: string;
  readonly computeUnitLimit: number;
  /** The base fee plus the priority fee at the limit: a send's `maxNetworkFee`. */
  readonly networkFee: bigint;
}

const request = z.object({
  wallet: z.string().refine((value) => isAddress(value)),
  recipient: z.string().refine((value) => isAddress(value)),
  amount: z.bigint().positive().max(U64_MAX),
  lifetime: z.object({
    blockhash: z.string().refine((value) => isBlockhash(value)),
    lastValidBlockHeight: z.bigint().nonnegative(),
  }),
  computeUnitPrice: z.bigint().nonnegative().max(MAX_UNIT_PRICE),
});

function validate(input: SendRequest): Checked<null> {
  if (!request.safeParse(input).success) return refuse('invalid_request');
  return checkRecipient(input.wallet, input.recipient, input.recipientAccount);
}

/** One signature, the wallet's, plus the priority fee at the limit, rounded up. */
function networkFeeOf(units: number, price: bigint): bigint {
  return LAMPORTS_PER_SIGNATURE + (BigInt(units) * price + 999_999n) / 1_000_000n;
}

function compile(
  input: SendRequest,
  units: number,
  instructions: readonly Instruction[],
): BuiltSend {
  const lifetime = {
    blockhash: input.lifetime.blockhash as Blockhash,
    lastValidBlockHeight: input.lifetime.lastValidBlockHeight,
  };
  const price = input.computeUnitPrice > 0n ? input.computeUnitPrice : undefined;
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (each) => setTransactionMessageFeePayer(input.wallet, each),
    (each) => setTransactionMessageLifetimeUsingBlockhash(lifetime, each),
    (each) => setTransactionMessageComputeUnitLimit(units, each),
    (each) => setTransactionMessageComputeUnitPrice(price, each),
    (each) => appendTransactionMessageInstructions(instructions, each),
  );
  return {
    wire: getBase64EncodedWireTransaction(compileTransaction(message)),
    computeUnitLimit: units,
    networkFee: networkFeeOf(units, input.computeUnitPrice),
  };
}

/**
 * An unsigned SOL transfer from the wallet, which pays the fee, to the
 * contact: a compute unit limit and price, then one System transfer. The
 * recipient is refused if it is the sender, a program or a token account.
 */
export function buildSolTransfer(input: SendRequest): Checked<BuiltSend> {
  const valid = validate(input);
  if (!valid.ok) return valid;
  const transfer = getTransferSolInstruction({
    source: createNoopSigner(input.wallet),
    destination: input.recipient,
    amount: input.amount,
  });
  return passes(compile(input, SOL_TRANSFER_UNITS, [transfer]));
}

/**
 * An unsigned token transfer from the wallet's associated token account to
 * the contact's: a compute unit limit and price, CreateIdempotent for the
 * contact's account (a no-op if it exists), then TransferChecked with the
 * registry's mint and decimals. The wallet pays the fee and any deposit.
 */
export async function buildTokenTransfer(
  input: SendRequest & { readonly token: TokenSymbol },
): Promise<Checked<BuiltSend>> {
  if (input.token === 'SOL' || !Object.hasOwn(TOKENS, input.token)) {
    return refuse('invalid_request');
  }
  const valid = validate(input);
  if (!valid.ok) return valid;
  const mint = mintOf(input.token);
  const wallet = createNoopSigner(input.wallet);
  const [source, destination] = await Promise.all([
    associatedTokenAddress(input.wallet, mint),
    associatedTokenAddress(input.recipient, mint),
  ]);
  const instructions = [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: wallet,
      ata: destination,
      owner: input.recipient,
      mint,
    }),
    getTransferCheckedInstruction({
      source,
      mint,
      destination,
      authority: wallet,
      amount: input.amount,
      decimals: TOKENS[input.token].decimals,
    }),
  ];
  return passes(compile(input, TOKEN_TRANSFER_UNITS, instructions));
}
