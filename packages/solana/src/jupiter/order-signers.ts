import { JupiterError } from './errors';
import type { Router } from './order-schema';
import type { DecodedTransaction } from './signers';

/**
 * Who signs an /order transaction and who pays its fees. From the docs
 * (7 Dec 2026, https://developers.jup.ag/docs/swap/advanced/gasless.md):
 * the fee payer is the taker, Jupiter's gas sponsor (automatic gasless), or
 * on a JupiterZ route the market maker, which signs during /execute.
 * VoxSol never sets `payer`, so no integrator pays, and every signer must be
 * one of those three: anyone else is refused.
 */

/** Jupiter's gas sponsor, named in the docs as the payer of automatically gasless orders. */
export const JUPITER_GAS_SPONSOR = 'gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB';

export const SIGNER_ROLES = ['taker', 'market_maker', 'jupiter_gas_sponsor'] as const;
export type SignerRole = (typeof SIGNER_ROLES)[number];

export interface OrderSigner {
  readonly address: string;
  readonly role: SignerRole;
  /** True when the transaction already carries this signer's signature. */
  readonly alreadySigned: boolean;
}

/** Who pays one kind of fee, and how much, as the response states it. */
export interface PaidBy {
  /** 'unstated' when the response names no payer for it. */
  readonly payer: SignerRole | 'unstated';
  readonly payerAddress: string | null;
  /** Jupiter's estimate in lamports, or null when it gives none. */
  readonly lamports: bigint | null;
}

export interface NetworkFees {
  /** True when someone other than the taker pays both the signature and the priority fee. */
  readonly gasless: boolean;
  /** The base fee. Its payer is the transaction's fee payer, its first signer, so always known. */
  readonly signature: PaidBy & { readonly payer: SignerRole; readonly payerAddress: string };
  /** Priority fees and tips (Jito, Nozomi). */
  readonly priority: PaidBy;
  /** Rent for accounts the transaction creates, such as the output token account. */
  readonly rent: PaidBy;
}

export interface SignerFields {
  readonly router: Router;
  readonly taker: string;
  readonly maker?: string | null | undefined;
  readonly gasless?: boolean | undefined;
  readonly signatureFeePayer?: string | null | undefined;
  readonly signatureFeeLamports?: bigint | undefined;
  readonly prioritizationFeePayer?: string | null | undefined;
  readonly prioritizationFeeLamports?: bigint | undefined;
  readonly rentFeePayer?: string | null | undefined;
  readonly rentFeeLamports?: bigint | undefined;
}

/**
 * Names every required signer and who pays what. Throws 'unexpected_signer'
 * for a signer nobody can identify, a market maker on a route that isn't
 * JupiterZ, or a taker who can't sign (absent, or its slot already filled);
 * 'response_mismatch' when the response's payers or `gasless` contradict
 * the transaction.
 */
export function orderSigners(
  transaction: DecodedTransaction,
  fields: SignerFields,
): { signers: readonly OrderSigner[]; networkFees: NetworkFees } {
  const maker = marketMaker(fields);
  const signers = transaction.signers.map((slot) => ({
    address: slot.address,
    role: roleOf(slot.address, fields.taker, maker),
    alreadySigned: slot.signature !== null,
  }));
  const taker = signers.find((signer) => signer.role === 'taker');
  if (taker === undefined) throw new JupiterError('unexpected_signer', { detail: 'no taker slot' });
  if (taker.alreadySigned) {
    throw new JupiterError('unexpected_signer', { detail: 'the taker slot is filled' });
  }
  const known = signers.map((signer) => ({ ...signer, role: knownRole(signer.role) }));
  return { signers: known, networkFees: networkFees(known, fields, maker) };
}

/**
 * The market maker, on JupiterZ routes only: `maker` when given, else the
 * `signatureFeePayer`, which the docs name as the maker on those routes. A
 * `maker` on any other route is refused.
 */
function marketMaker(fields: SignerFields): string | null {
  const named = fields.maker ?? '';
  if (fields.router !== 'jupiterz') {
    if (named !== '') throw new JupiterError('unexpected_signer', { detail: 'maker off RFQ' });
    return null;
  }
  if (named !== '') return named;
  const payer = fields.signatureFeePayer ?? null;
  return payer === fields.taker || payer === JUPITER_GAS_SPONSOR ? null : payer;
}

function roleOf(address: string, taker: string, maker: string | null): SignerRole | null {
  if (address === taker) return 'taker';
  if (address === maker) return 'market_maker';
  if (address === JUPITER_GAS_SPONSOR) return 'jupiter_gas_sponsor';
  return null;
}

function knownRole(role: SignerRole | null): SignerRole {
  if (role === null) {
    throw new JupiterError('unexpected_signer', { detail: 'an unidentified signer' });
  }
  return role;
}

function networkFees(
  signers: readonly OrderSigner[],
  fields: SignerFields,
  maker: string | null,
): NetworkFees {
  const first = signers[0];
  if (first === undefined) throw new JupiterError('unexpected_signer', { detail: 'no signers' });
  const stated = fields.signatureFeePayer ?? null;
  if (stated !== null && stated !== first.address) {
    throw new JupiterError('response_mismatch', { detail: 'another fee payer' });
  }
  const signature = {
    payer: first.role,
    payerAddress: first.address,
    lamports: fields.signatureFeeLamports ?? null,
  };
  const named = { signers, taker: fields.taker, maker };
  const priority = statedPayer(
    named,
    fields.prioritizationFeePayer,
    fields.prioritizationFeeLamports,
  );
  const rent = statedPayer(named, fields.rentFeePayer, fields.rentFeeLamports);
  const gasless =
    signature.payer !== 'taker' && priority.payer !== 'taker' && priority.payer !== 'unstated';
  if (fields.gasless !== undefined && fields.gasless !== gasless) {
    throw new JupiterError('response_mismatch', { detail: 'gasless contradicts the payers' });
  }
  return { gasless, signature, priority, rent };
}

/**
 * A named payer of a nonzero (or unstated) amount must be one of the
 * transaction's signers: paying takes a signature. A payer named for 0
 * lamports pays nothing, so it needn't sign (a JupiterZ order whose output
 * token account already exists names a rent payer that signs nothing), but
 * it must still be someone the docs identify.
 */
function statedPayer(
  named: { signers: readonly OrderSigner[]; taker: string; maker: string | null },
  address: string | null | undefined,
  lamports: bigint | undefined,
): PaidBy {
  if (address === undefined || address === null) {
    return { payer: 'unstated', payerAddress: null, lamports: lamports ?? null };
  }
  const signer = named.signers.find((candidate) => candidate.address === address);
  if (signer !== undefined)
    return { payer: signer.role, payerAddress: address, lamports: lamports ?? null };
  if (lamports !== 0n) {
    throw new JupiterError('response_mismatch', { detail: 'a paying payer does not sign' });
  }
  const role = knownRole(roleOf(address, named.taker, named.maker));
  return { payer: role, payerAddress: address, lamports };
}
