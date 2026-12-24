import type { KeyPairSigner } from '@solana/kit';
import type { AllowancePermit } from '../gate/permit';
import { signAllowance, type LatestPermit } from '@/features/signing/sign-allowance';
import { signLikePrivy } from '@/features/signing/test/checked-send';
import { readySigner } from '@/features/signing/test/ready-signer';
import type { Signer } from '@/features/signing/use-signer';

/** A main wallet that signs once its passkey is given, as Privy's does. */
export interface Passkey {
  /** What `useSigner` gives the screens. */
  readonly signer: Signer;
  /** How many times the person has been asked. */
  asked: number;
  /** What the person does when asked. It is given at once unless a test says otherwise. */
  given: () => Promise<void>;
  /** Runs once the passkey is given, just before the wallet signs. */
  beforeSigning: (() => void) | null;
}

/** Leaves the next prompts open, as while the person looks for their finger. Returns what gives the passkey. */
export function leaveOpen(passkey: Passkey): () => void {
  let give: () => void = () => undefined;
  passkey.given = () =>
    new Promise((resolve) => {
      give = resolve;
    });
  return () => {
    passkey.given = () => Promise.resolve();
    give();
  };
}

/** For tests: the app's own signing steps over a real key, with only Privy's prompt stood in for. */
export function passkeyOf(main: KeyPairSigner): Passkey {
  const wallet = { keys: main.keyPair, address: main.address };
  const deps = {
    signer: {
      wallet: main.address,
      mfaEnrolled: true,
      promptMfa: async () => {
        passkey.asked += 1;
        await passkey.given();
      },
      cancelMfa: () => undefined,
      signMessage: () => Promise.reject(new Error('not asked for')),
      signTransaction: (bytes: Uint8Array) => {
        passkey.beforeSigning?.();
        return signLikePrivy(bytes, main.keyPair, main.address);
      },
    },
    supported: true,
    now: () => performance.now(),
  };
  const passkey: Passkey = {
    signer: readySigner(wallet, {
      signAllowance: (permit: AllowancePermit, latest: LatestPermit) =>
        signAllowance(deps, permit, latest),
    }),
    asked: 0,
    given: () => Promise.resolve(),
    beforeSigning: null,
  };
  return passkey;
}
