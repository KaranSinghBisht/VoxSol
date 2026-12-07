import { isOffCurveAddress, type Address } from '@solana/kit';
import type { RawAccount } from '../observe/accounts';
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../programs';
import { passes, refuse, type Checked } from '../refusal';

/** The programs that own programs and their data. */
const LOADERS: readonly string[] = [
  'NativeLoader1111111111111111111111111111111',
  'BPFLoader1111111111111111111111111111111111',
  'BPFLoader2111111111111111111111111111111111',
  'BPFLoaderUpgradeab1e11111111111111111111111',
  'LoaderV411111111111111111111111111111111111',
];

/**
 * Checks a recipient against what the chain says the address is. The caller
 * reads it over its own RPC (`getAccountInfo`, base64) and passes the account,
 * or null when nothing exists there yet, which is a fresh wallet. A plain
 * System-owned account with no data is a wallet. Refused: the sender itself
 * (`recipient_is_sender`), a program or its data (`recipient_is_program`), a
 * token account (`recipient_is_token_account`, since tokens sent to it as
 * an owner would be lost), and any other program's account or any address
 * off the Ed25519 curve, which no key can sign for (`recipient_not_wallet`).
 */
export function checkRecipient(
  wallet: Address,
  recipient: Address,
  account: RawAccount | null,
): Checked<null> {
  if (recipient === wallet) return refuse('recipient_is_sender');
  const classified = classify(account);
  if (!classified.ok) return classified;
  // A wallet is a key pair, so its address is on the Ed25519 curve. A
  // program-derived address is not, even before anything is stored there.
  return isOffCurveAddress(recipient) ? refuse('recipient_not_wallet') : passes(null);
}

function classify(account: RawAccount | null): Checked<null> {
  if (account === null || account.lamports === 0n) return passes(null);
  if (account.executable || LOADERS.includes(account.programOwner)) {
    return refuse('recipient_is_program');
  }
  if (account.programOwner === TOKEN_PROGRAM || account.programOwner === TOKEN_2022_PROGRAM) {
    return refuse('recipient_is_token_account');
  }
  const isWallet = account.programOwner === SYSTEM_PROGRAM && account.data.length === 0;
  return isWallet ? passes(null) : refuse('recipient_not_wallet');
}
