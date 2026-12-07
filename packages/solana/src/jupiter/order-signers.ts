import { JupiterError } from './errors';
import type { Router } from './order-schema';
import type { DecodedTransaction } from './signers';

/**
 * Who signs an /order transaction and who pays its network fee. From the
 * docs (7 Dec 2026, https://developers.jup.ag/docs/swap/advanced/gasless.md):
 * the fee payer is the taker, Jupiter's gas sponsor (automatic gasless), or
 * on a JupiterZ route the market maker, which signs during /execute.
 * VoxSol never sets `payer`, so no integrator pays.
 */

/** Jupiter's gas sponsor, the fee payer of automatically gasless orders. */
export const JUPITER_GAS_SPONSOR = 'gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB';

export const SIGNER_ROLES = [
  'taker',
  'market_maker',
  'jupiter_gas_sponsor',
  'unidentified',
] as const;
export type SignerRole = (typeof SIGNER_ROLES)[number];

export interface OrderSigner {
  readonly address: string;
  readonly role: SignerRole;
  /** True when the transaction already carries this signer's signature. */
  readonly alreadySigned: boolean;
}

export interface NetworkFee {
  /** True when someone other than the taker pays the signature and priority fees. */
  readonly gasless: boolean;
  /** Who pays them: the transaction's fee payer, its first signer. */
  readonly payer: Exclude<SignerRole, 'unidentified'>;
  readonly payerAddress: string;
}

export interface SignerFields {
  readonly router: Router;
  readonly taker: string;
  readonly signatureFeePayer?: string | null | undefined;
  readonly gasless?: boolean | undefined;
  readonly maker?: string | undefined;
}

/**
 * Names every required signer and the fee payer. Throws 'unexpected_signer'
 * when the taker can't sign (absent, or its slot already filled) or the fee
 * payer is nobody the docs explain, and 'response_mismatch' when the
 * response's `signatureFeePayer` or `gasless` contradicts the transaction.
 */
export function orderSigners(
  transaction: DecodedTransaction,
  fields: SignerFields,
): { signers: readonly OrderSigner[]; networkFee: NetworkFee } {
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
  const networkFee = feePayer(signers, fields);
  return { signers: Object.freeze(signers), networkFee };
}

/**
 * The market maker: `maker` when given; on a JupiterZ route the docs also
 * name it as the `signatureFeePayer` ("MM addresses vary per quote").
 */
function marketMaker(fields: SignerFields): string | null {
  if (fields.maker !== undefined) return fields.maker;
  const payer = fields.signatureFeePayer ?? null;
  const isMaker = fields.router === 'jupiterz' && payer !== fields.taker;
  return isMaker && payer !== JUPITER_GAS_SPONSOR ? payer : null;
}

function roleOf(address: string, taker: string, maker: string | null): SignerRole {
  if (address === taker) return 'taker';
  if (address === maker) return 'market_maker';
  if (address === JUPITER_GAS_SPONSOR) return 'jupiter_gas_sponsor';
  return 'unidentified';
}

function feePayer(signers: readonly OrderSigner[], fields: SignerFields): NetworkFee {
  const first = signers[0];
  if (first === undefined || first.role === 'unidentified') {
    throw new JupiterError('unexpected_signer', { detail: 'the fee payer is not explained' });
  }
  const stated = fields.signatureFeePayer ?? null;
  if (stated !== null && stated !== first.address) {
    throw new JupiterError('response_mismatch', { detail: 'another fee payer' });
  }
  const gasless = first.role !== 'taker';
  if (fields.gasless !== undefined && fields.gasless !== gasless) {
    throw new JupiterError('response_mismatch', { detail: 'gasless contradicts the fee payer' });
  }
  return { gasless, payer: first.role, payerAddress: first.address };
}
