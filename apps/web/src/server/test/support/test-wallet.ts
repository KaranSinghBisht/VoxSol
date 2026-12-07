import {
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  signBytes,
  type Address,
  type Signature,
} from '@solana/kit';
import {
  acceptPrivacyNotice,
  acceptTerms,
  confirmAdult,
  setUserWallet,
  upsertUser,
  type Db,
  type User,
} from '@voxsol/db';
import { buildSignedMessage, type SignedMessage } from '@voxsol/solana/message';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/features/onboarding/contract';
import { base58Of } from '@/features/signing/wire-fields';

/** A throwaway Ed25519 key made for the test: never anyone's wallet. */
export async function throwawayWallet() {
  const keys = await generateKeyPair();
  return { keys, address: await getAddressFromPublicKey(keys.publicKey) };
}

export type TestWallet = Awaited<ReturnType<typeof throwawayWallet>>;

/** A valid address made of one repeated byte: nobody's wallet. */
export const addressOf = (byte: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(byte));

/** `signer`'s signature (base58) over the exact bytes of `message`, as the browser makes it. */
export async function signedBy(signer: TestWallet, message: SignedMessage): Promise<Signature> {
  const built = buildSignedMessage(message);
  if (!built.ok) throw new Error(built.problem);
  return base58Of(await signBytes(signer.keys.privateKey, built.value));
}

/** A user who has completed first use with `wallet`, stored as the route would store it. */
export async function onboardedUser(db: Db, privyUserId: string, wallet: Address): Promise<User> {
  const user = await upsertUser(db, privyUserId);
  await setUserWallet(db, user.id, wallet);
  await confirmAdult(db, user.id);
  await acceptTerms(db, user.id, CURRENT_TERMS_VERSION);
  return acceptPrivacyNotice(db, user.id, CURRENT_PRIVACY_VERSION);
}
