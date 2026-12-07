import type { Address } from '@solana/kit';
import type { DecodedTransaction } from '../decode/types';
import { passes, refuse, type Checked } from '../refusal';

/**
 * A co-signer the caller names, such as a JupiterZ market maker or Jupiter's
 * gasless sponsor, taken from the order response. Its signature slot may still
 * be empty when the browser checks: Jupiter adds the market maker's signature
 * during `/execute`.
 */
export interface Counterparty {
  readonly address: Address;
  /** Whether it may pay the network fee (a market maker or a gasless sponsor does). */
  readonly mayPayFee: boolean;
}

/** Who may sign and who may pay. */
export interface SignerPolicy {
  /** The user's wallet: always a required signer, and the fee payer unless a counterparty pays. */
  readonly wallet: Address;
  readonly counterparties?: readonly Counterparty[];
}

function mayPay(policy: SignerPolicy, payer: Address): boolean {
  if (payer === policy.wallet) return true;
  return (policy.counterparties ?? []).some((each) => each.address === payer && each.mayPayFee);
}

function maySign(policy: SignerPolicy, signer: Address): boolean {
  if (signer === policy.wallet) return true;
  return (policy.counterparties ?? []).some((each) => each.address === signer);
}

/**
 * Checks the transaction's signers and fee payer against the policy: the fee
 * payer must be the wallet or a counterparty allowed to pay
 * (`unexpected_fee_payer`); the wallet must be a required signer
 * (`wallet_not_signer`); and every other required signer must be a named
 * counterparty (`unexpected_signer`). Signatures already present don't
 * matter here: a signature can't change what the message does.
 */
export function checkSigners(transaction: DecodedTransaction, policy: SignerPolicy): Checked<null> {
  if (!mayPay(policy, transaction.feePayer)) return refuse('unexpected_fee_payer');
  const signers = transaction.signers.map((signer) => signer.address);
  if (!signers.includes(policy.wallet)) return refuse('wallet_not_signer');
  if (!signers.every((signer) => maySign(policy, signer))) return refuse('unexpected_signer');
  return passes(null);
}
