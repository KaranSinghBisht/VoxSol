import type { Address } from '@solana/kit';
import type {
  AccountDeposit,
  BalanceDiff,
  ContactCounterparty,
  TokenMovement,
  Valuation,
  ValuedTokenAmount,
} from '@voxsol/spoken-preview';
import { mintOf } from '../derive';
import type { Movement, ObservedChange, OpenedAccount } from '../observe/types';

const SOL_MINT = mintOf('SOL');

/** What an amount of a token is worth, or null when no price is known. The caller prices it. */
export type ValueOf = (mint: Address, baseUnits: bigint) => Valuation | null;

/** Who the tokens go to, as the user knows them. */
export type PreviewContext =
  | {
      readonly kind: 'send';
      /** The contact from the signed address book, with its name as ContactName gives it. */
      readonly contact: ContactCounterparty;
    }
  | {
      readonly kind: 'swap';
      readonly venue: string;
      /** What arrives, and the minimum the user approved. */
      readonly output: { readonly mint: Address; readonly minimum: bigint };
      readonly routingFee?: ValuedTokenAmount;
    };

interface Deposit {
  readonly lamports: bigint;
  readonly holder: AccountDeposit['holder'];
  readonly mint: Address;
}

const total = (accounts: readonly OpenedAccount[]) =>
  accounts.reduce((sum, each) => sum + each.lamports, 0n);

/**
 * SOL that opens a token account rather than reaching someone, counted only
 * for accounts that did not exist before: in a send, the contact's new
 * account, which they keep; in a swap, the user's own new account, less any
 * part a gasless sponsor paid.
 */
function depositOf(observed: ObservedChange, context: PreviewContext): Deposit | null {
  const { openedForOthers, openedOwnAccounts } = observed.deposits;
  if (context.kind === 'send') {
    const [first] = openedForOthers;
    const lamports = total(openedForOthers);
    return first && lamports > 0n ? { lamports, holder: 'recipient', mint: first.mint } : null;
  }
  const own =
    openedOwnAccounts.find((each) => each.mint === context.output.mint) ?? openedOwnAccounts[0];
  if (own === undefined) return null;
  const sol = observed.movements.find((each) => each.mint === SOL_MINT);
  const sponsored = context.output.mint === SOL_MINT ? 0n : (sol?.arrives ?? 0n);
  const paid = total(openedOwnAccounts) - sponsored;
  return paid > 0n ? { lamports: paid, holder: 'you', mint: own.mint } : null;
}

/** One observed movement as the preview's movements, with SOL's deposit taken out. */
function previewMovements(
  movement: Movement,
  context: PreviewContext,
  deposit: bigint,
  valueOf: ValueOf,
): TokenMovement[] {
  const { mint } = movement;
  const isSol = mint === SOL_MINT;
  const leaves = isSol && context.kind === 'send' ? movement.leaves - deposit : movement.leaves;
  const counterparty =
    context.kind === 'send' ? context.contact : { kind: 'swap' as const, venue: context.venue };
  const result: TokenMovement[] = [];
  if (leaves > 0n) {
    result.push({
      mint,
      baseUnits: leaves,
      value: valueOf(mint, leaves),
      direction: 'out',
      counterparty,
    });
  }
  const arrives = arrivalOf(movement, context);
  if (arrives > 0n) {
    result.push({ mint, baseUnits: arrives, value: valueOf(mint, arrives), direction: 'in' });
  }
  return result;
}

/**
 * The preview reads what arrives as a guaranteed minimum, so a swap's output
 * is stated as the lower of the simulated amount and the approved minimum,
 * and SOL a gasless sponsor sends to pay for the user's new account is not
 * stated as SOL arriving.
 */
function arrivalOf(movement: Movement, context: PreviewContext): bigint {
  if (context.kind === 'send') return movement.arrives;
  if (movement.mint === context.output.mint) {
    return movement.arrives < context.output.minimum ? movement.arrives : context.output.minimum;
  }
  return movement.mint === SOL_MINT ? 0n : movement.arrives;
}

/**
 * Turns a verified observation into the `BalanceDiff` that
 * `@voxsol/spoken-preview` reads out: what leaves goes to the contact or the
 * swap venue; native and wrapped SOL are already one movement; the network
 * fee is the user's only when the user pays it; and a deposit that opens a
 * token account is stated apart from the SOL sent. Values come from
 * `valueOf`, which the caller prices; symbols and decimals come from the
 * token registry inside the preview.
 */
export function toBalanceDiff(
  observed: ObservedChange,
  context: PreviewContext,
  valueOf: ValueOf,
): BalanceDiff {
  const deposit = depositOf(observed, context);
  const movements = observed.movements.flatMap((each) =>
    previewMovements(each, context, deposit?.lamports ?? 0n, valueOf),
  );
  const { fee } = observed;
  const feeLamports = fee.paidByUser ? fee.base + fee.priority : 0n;
  const accountDeposit: AccountDeposit | undefined =
    deposit === null ? undefined : { ...deposit, value: valueOf(SOL_MINT, deposit.lamports) };
  return {
    movements,
    networkFee: { lamports: feeLamports, value: valueOf(SOL_MINT, feeLamports) },
    ...(context.kind === 'swap' && context.routingFee ? { routingFee: context.routingFee } : {}),
    ...(accountDeposit ? { accountDeposit } : {}),
  };
}
