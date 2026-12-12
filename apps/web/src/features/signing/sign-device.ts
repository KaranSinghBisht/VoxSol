import {
  assertIsTransactionWithBlockhashLifetime,
  assertIsTransactionWithinSizeLimit,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  getTransactionLifetimeConstraintFromCompiledTransactionMessage,
  type Address,
  type Transaction,
} from '@solana/kit';
import type { DeviceKeySigner } from '../allowance/device/status';
import {
  consumePermit,
  permitIsFor,
  readSignedPermit,
  unsignedWire,
  type AllowancePermit,
} from '../allowance/gate/permit';
import { fail, type Signed } from './prompt-then-sign';

export interface SignedDevice {
  /** The permit whose transaction was signed: the one to submit. */
  readonly permit: AllowancePermit;
  readonly bytes: Uint8Array;
}

/**
 * Hands over the permit to sign, once the tap has been given. The screen
 * re-reads and re-gates, and returns that permit only when it shows the
 * same sheet. Null signs nothing.
 */
export type LatestPermit = () => Promise<AllowancePermit | null>;

/**
 * A decoded wire carries message bytes and empty signature slots. Kit will not
 * hand that to a partial signer until the packet is within the size limit and
 * the message's blockhash has been read back as a lifetime. The signature
 * still covers only the message bytes.
 */
async function signable(wire: Uint8Array) {
  const decoded = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);
  const lifetimeConstraint =
    await getTransactionLifetimeConstraintFromCompiledTransactionMessage(message);
  const transaction = { ...decoded, lifetimeConstraint };
  assertIsTransactionWithBlockhashLifetime(transaction);
  assertIsTransactionWithinSizeLimit(transaction);
  return transaction;
}

function withSignature(decoded: Transaction, signer: Address, signature: Uint8Array): Uint8Array {
  const signed: Transaction = {
    ...decoded,
    signatures: { ...decoded.signatures, [signer]: signature },
  };
  return Uint8Array.from(getTransactionEncoder().encode(signed));
}

/**
 * Signs one allowance permit with the device key. The tap comes first: this
 * is called with nothing awaited before it, and there is no passkey. The
 * fresh permit is taken only when `latest` says the sheet still matches.
 * A permit that was taken is never put back.
 */
export async function signDevice(
  signer: DeviceKeySigner,
  permit: AllowancePermit,
  latest: LatestPermit,
  now: () => number,
): Promise<Signed<SignedDevice>> {
  if (!permitIsFor(permit, signer.address)) return fail('not_checked');
  const started = now();
  const handed = await latest();
  if (handed === null) return fail('withheld');
  if (!consumePermit(handed, signer.address)) return fail('not_checked');
  const wire = unsignedWire(handed);
  if (wire === null) return fail('not_checked');
  try {
    const decoded = await signable(wire);
    const [slots] = await signer.signTransactions([decoded]);
    const signature = slots?.[signer.address];
    if (signature === undefined) return fail('wallet_unavailable');
    const bytes = withSignature(decoded, signer.address, signature);
    if ((await readSignedPermit(handed, bytes)) === null) return fail('changed_after_signing');
    return {
      ok: true,
      value: { permit: handed, bytes },
      timing: { mfaMs: 0, signMs: now() - started },
    };
  } catch {
    // The signer threw, or the bytes were not a transaction. No signature is kept.
    return fail('wallet_unavailable');
  }
}
