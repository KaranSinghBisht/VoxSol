import type { Address } from '@solana/kit';
import { mintOf } from '../derive';
import type { ObservedAccount, ObservedChange } from '../observe/types';
import { passes, refuse, type Checked } from '../refusal';
import type { SendApproval } from './approval';
import { checkAuthorities, checkReserve, firstRefusal, movementOf, onlyMints } from './outcome';
import type { SendAccounts } from './send-instructions';

const SOL_MINT = mintOf('SOL');

function accountAt(observed: ObservedChange, address: Address | null): ObservedAccount | undefined {
  return observed.accounts.find((each) => each.address === address);
}

/** The wallet pays the network fee of a send, and no more than the cap. */
function checkSendFee(observed: ObservedChange, approval: SendApproval): Checked<null> {
  const { fee } = observed;
  if (!fee.paidByUser) return refuse('unexpected_fee_payer');
  return fee.base + fee.priority > approval.maxNetworkFee ? refuse('fee_too_high') : passes(null);
}

/** Exactly the approved SOL leaves, all of it to the contact, and no account is opened. */
function checkSolOutcome(observed: ObservedChange, approval: SendApproval): Checked<null> {
  const sol = movementOf(observed, SOL_MINT);
  if (sol.arrives > 0n || sol.leaves !== approval.amount) return refuse('wrong_amount');
  const { deposits } = observed;
  if (deposits.intoOwnAccounts > 0n || deposits.openedForOthers.length > 0) {
    return refuse('deposit_too_high');
  }
  const recipient = accountAt(observed, approval.recipient);
  const received = (recipient?.after?.lamports ?? 0n) - (recipient?.before?.lamports ?? 0n);
  return received === approval.amount ? passes(null) : refuse('wrong_recipient');
}

/**
 * The only account opened is the recipient's, owned by the recipient, for
 * the approved token, holding no more than the deposit the user heard.
 * Returns the deposit it holds.
 */
function checkOpened(
  observed: ObservedChange,
  approval: SendApproval,
  destination: Address | null,
): Checked<bigint> {
  let deposit = 0n;
  for (const opened of observed.deposits.openedForOthers) {
    if (opened.address !== destination) return refuse('unexpected_movement');
    if (opened.owner !== approval.recipient || opened.mint !== mintOf(approval.token)) {
      return refuse('wrong_recipient');
    }
    if (opened.lamports > approval.accountDeposit) return refuse('deposit_too_high');
    deposit += opened.lamports;
  }
  if (observed.deposits.intoOwnAccounts > 0n) return refuse('deposit_too_high');
  return passes(deposit);
}

/** The recipient's derived account belongs to the recipient and gains exactly the amount. */
function checkRecipientAccount(
  observed: ObservedChange,
  approval: SendApproval,
  destination: Address | null,
): Checked<null> {
  const account = accountAt(observed, destination);
  const after = account?.after?.token;
  if (after?.owner !== approval.recipient || after.mint !== mintOf(approval.token)) {
    return refuse('wrong_recipient');
  }
  const received = after.amount - (account?.before?.token?.amount ?? 0n);
  return received === approval.amount ? passes(null) : refuse('wrong_recipient');
}

/** Exactly the approved tokens leave; the only SOL that leaves is the account deposit. */
function checkTokenOutcome(
  observed: ObservedChange,
  approval: SendApproval,
  accounts: SendAccounts,
): Checked<null> {
  const token = movementOf(observed, mintOf(approval.token));
  if (token.arrives > 0n || token.leaves !== approval.amount) return refuse('wrong_amount');
  const deposit = checkOpened(observed, approval, accounts.destination);
  if (!deposit.ok) return deposit;
  const sol = movementOf(observed, SOL_MINT);
  if (sol.arrives > 0n || sol.leaves !== deposit.value) return refuse('unexpected_movement');
  return checkRecipientAccount(observed, approval, accounts.destination);
}

/**
 * Checks what a send actually did against the approval: nothing the user
 * controls changes hands (`authority_changed`) or closes (`account_closed`);
 * the wallet pays a fee under the cap (`fee_too_high`); only the approved
 * token, and SOL for a deposit, move (`unexpected_movement`); exactly the
 * approved amount leaves (`wrong_amount`) and arrives at the contact or the
 * contact's derived token account (`wrong_recipient`); the deposit is no
 * more than the user heard (`deposit_too_high`); and the wallet keeps its
 * SOL reserve (`sol_reserve`).
 */
export function verifySendOutcome(
  observed: ObservedChange,
  approval: SendApproval,
  accounts: SendAccounts,
): Checked<null> {
  const mints = approval.token === 'SOL' ? [SOL_MINT] : [SOL_MINT, mintOf(approval.token)];
  return firstRefusal([
    () => checkAuthorities(observed),
    () => (observed.closedAccounts.length === 0 ? passes(null) : refuse('account_closed')),
    () => checkSendFee(observed, approval),
    () => onlyMints(observed, mints),
    () =>
      approval.token === 'SOL'
        ? checkSolOutcome(observed, approval)
        : checkTokenOutcome(observed, approval, accounts),
    () => checkReserve(observed),
  ]);
}
