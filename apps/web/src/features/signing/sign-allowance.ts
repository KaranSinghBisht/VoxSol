import {
  consumePermit,
  permitIsFor,
  readSignedPermit,
  unsignedWire,
  type AllowancePermit,
} from '../allowance/gate/permit';
import { fail, promptThenSign, type Signed } from './prompt-then-sign';
import { signerOf, stepsFor, type SigningDeps } from './sign-steps';

/**
 * Hands over the permit to sign, once the passkey has been given. The screen
 * re-reads and re-gates, and returns that permit only when `sameExit` agrees.
 * Null signs nothing. A young permit is not a reason to skip the new read.
 */
export type LatestPermit = () => Promise<AllowancePermit | null>;

export interface SignedPermit {
  /** The permit whose transaction was signed: the one to submit. */
  readonly permit: AllowancePermit;
  readonly bytes: Uint8Array;
}

/**
 * Signs one allowance permit. The passkey prompt comes first, before
 * anything is awaited, and the permit is taken once it has been given: a
 * transaction lives about half a minute, and a finger can take longer to
 * find. A permit that was taken is never put back.
 */
export async function signAllowance(
  deps: SigningDeps,
  permit: AllowancePermit,
  latest: LatestPermit,
): Promise<Signed<SignedPermit>> {
  const signer = signerOf(deps);
  if ('ok' in signer) return signer;
  // Synchronous, so nothing is awaited between the tap and the prompt.
  if (!permitIsFor(permit, signer.wallet)) return fail('not_checked');
  const taken = { permit };
  const signed = await promptThenSign({
    ...stepsFor(deps, signer),
    bytes: async () => {
      const handed = await latest();
      if (handed === null) return 'withheld';
      if (!consumePermit(handed, signer.wallet)) return 'not_checked';
      taken.permit = handed;
      return unsignedWire(handed) ?? 'not_checked';
    },
    sign: signer.signTransaction,
  });
  if (!signed.ok) return signed;
  const { value: bytes, timing } = signed;
  if ((await readSignedPermit(taken.permit, bytes)) === null) return fail('changed_after_signing');
  return { ok: true, value: { permit: taken.permit, bytes }, timing };
}
