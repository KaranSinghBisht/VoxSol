import { isAddress, type Address } from '@solana/kit';
import { U64_MAX } from '@voxsol/intents/base-units';
import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import { z } from 'zod';
import type { Counterparty } from '../check/signers';
import { passes, refuse, type Checked } from '../refusal';

/**
 * Swaps and sends never spend the last 0.005 SOL in the wallet on anything
 * but fees, so the user can always pay to stop the AI or move their money
 * (PLAN.md section 2). See checkReserve for the exact rule.
 */
export const SOL_RESERVE_LAMPORTS = 5_000_000n;

/**
 * What the user heard and agreed to for a send. Amounts are base units; the
 * token's mint and decimals come from the registry, never from the caller.
 */
export interface SendApproval {
  readonly kind: 'send';
  readonly wallet: Address;
  readonly token: TokenSymbol;
  /** Exactly this many base units leave. */
  readonly amount: bigint;
  /** The contact's wallet address, from the user's signed address book. */
  readonly recipient: Address;
  /** The most the network fee (base and priority) may be, in lamports. */
  readonly maxNetworkFee: bigint;
  /**
   * The deposit the user heard for opening the recipient's token account, in
   * lamports: 0 when the recipient already has one, and always 0 for SOL.
   */
  readonly accountDeposit: bigint;
}

/** What the user heard and agreed to for a swap. */
export interface SwapApproval {
  readonly kind: 'swap';
  readonly wallet: Address;
  /** At most this much of the input leaves. */
  readonly input: { readonly token: TokenSymbol; readonly maxAmount: bigint };
  /** At least this much of the output arrives. */
  readonly output: { readonly token: TokenSymbol; readonly minAmount: bigint };
  /** The most the network fee and any tips together may take from the user, in lamports. */
  readonly maxFeesAndTips: bigint;
  /** The most the user may put into opening their own token accounts, in lamports. */
  readonly maxAccountDeposit: bigint;
  /**
   * The highest routing fee rate the user was shown, in basis points: the
   * order's total `feeBps`. A route charging more is refused.
   */
  readonly maxRoutingFeeBps: number;
  /** Co-signers named in the order response: a JupiterZ market maker, a gasless sponsor. */
  readonly counterparties: readonly Counterparty[];
}

export type Approval = SendApproval | SwapApproval;

const address = z.string().refine((value) => isAddress(value));
const amount = z.bigint().positive().max(U64_MAX);
const lamports = z.bigint().nonnegative().max(U64_MAX);
const token = z.enum(TOKEN_SYMBOLS);

const sendApproval = z
  .strictObject({
    kind: z.literal('send'),
    wallet: address,
    token,
    amount,
    recipient: address,
    maxNetworkFee: lamports,
    accountDeposit: lamports,
  })
  .refine((approval) => approval.recipient !== approval.wallet)
  .refine((approval) => approval.token !== 'SOL' || approval.accountDeposit === 0n);

const swapApproval = z
  .strictObject({
    kind: z.literal('swap'),
    wallet: address,
    input: z.strictObject({ token, maxAmount: amount }),
    output: z.strictObject({ token, minAmount: amount }),
    maxFeesAndTips: lamports,
    maxAccountDeposit: lamports,
    maxRoutingFeeBps: z.number().int().min(0).max(10_000),
    counterparties: z.array(z.strictObject({ address, mayPayFee: z.boolean() })).max(2),
  })
  .refine((approval) => approval.input.token !== approval.output.token)
  .refine((approval) => approval.counterparties.every((each) => each.address !== approval.wallet));

const approvalSchema = z.union([sendApproval, swapApproval]);

/**
 * Checks an approval before anything is compared with it: valid addresses,
 * registry tokens, amounts from 1 to the u64 maximum, caps of zero or more,
 * no extra fields. A send can't go to the wallet itself, and a swap can't
 * swap a token for itself. Anything else is `invalid_approval`.
 */
export function validateApproval(value: unknown): Checked<Approval> {
  const parsed = approvalSchema.safeParse(value);
  return parsed.success ? passes(parsed.data as Approval) : refuse('invalid_approval');
}
