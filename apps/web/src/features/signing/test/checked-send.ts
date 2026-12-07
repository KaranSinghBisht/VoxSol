import {
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  signBytes,
  type Address,
  type Transaction,
} from '@solana/kit';
import type { ObservationRpc, RawAccount } from '@voxsol/solana/observe';
import { buildSolTransfer } from '@voxsol/solana/send';
import { checkTransaction, type CheckedTransaction } from '@voxsol/solana/verify';

const SYSTEM_PROGRAM = '11111111111111111111111111111111' as Address;
const ONE_SOL = 1_000_000_000n;
const AMOUNT = 1_000_000n;
const FEE = 5_000n;

/** A throwaway Ed25519 key made for the test: never anyone's wallet. */
export async function throwawayWallet() {
  const keys = await generateKeyPair();
  return { keys, address: await getAddressFromPublicKey(keys.publicKey) };
}

function walletAccount(lamports: bigint): RawAccount {
  return { lamports, programOwner: SYSTEM_PROGRAM, executable: false, data: new Uint8Array() };
}

/**
 * An RPC that answers from a script: the wallet and the friend before and
 * after a 0.001 SOL send, every other account missing, as the checker's own
 * scenario tests do.
 */
function scriptedRpc(wallet: Address, friend: Address): ObservationRpc {
  const before = new Map([
    [wallet, walletAccount(ONE_SOL)],
    [friend, walletAccount(ONE_SOL)],
  ]);
  const after = new Map([
    [wallet, walletAccount(ONE_SOL - AMOUNT - FEE)],
    [friend, walletAccount(ONE_SOL + AMOUNT)],
  ]);
  return {
    getAccounts: (addresses) =>
      Promise.resolve({ slot: 1n, accounts: addresses.map((each) => before.get(each) ?? null) }),
    simulate: (_wire, addresses) =>
      Promise.resolve({
        failed: false,
        accounts: addresses.map((each) => after.get(each) ?? null),
        fee: null,
        preBalances: null,
        preTokenBalances: null,
        loadedAddresses: null,
      }),
  };
}

/** A 0.001 SOL send from `wallet` that checkTransaction passed. */
export async function checkedSend(wallet: Address): Promise<CheckedTransaction> {
  const friend = (await throwawayWallet()).address;
  const blockhash = getAddressDecoder().decode(new Uint8Array(32).fill(250));
  const built = buildSolTransfer({
    wallet,
    recipient: friend,
    recipientAccount: walletAccount(ONE_SOL),
    amount: AMOUNT,
    lifetime: { blockhash, lastValidBlockHeight: 1_000n },
    computeUnitPrice: 0n,
  });
  if (!built.ok) throw new Error(`could not build: ${built.reason}`);
  const approval = {
    kind: 'send',
    wallet,
    token: 'SOL',
    amount: AMOUNT,
    recipient: friend,
    maxNetworkFee: built.value.networkFee,
    accountDeposit: 0n,
  } as const;
  const checked = await checkTransaction(built.value.wire, approval, {
    loadLookupTables: () => Promise.resolve({}),
    rpc: scriptedRpc(wallet, friend),
  });
  if (!checked.ok) throw new Error(`the check refused: ${checked.reason}`);
  return checked.value;
}

/**
 * What Privy's embedded wallet does on its local path (3.52.1,
 * useSignTransactionWithPrivyWallet): sign the message bytes and put the
 * signature into the wallet's slot. `change` lets a test tamper first.
 */
export async function signLikePrivy(
  bytes: Uint8Array,
  keys: CryptoKeyPair,
  wallet: Address,
  change: (transaction: Transaction) => Transaction = (same) => same,
): Promise<Uint8Array> {
  const decoded = change(getTransactionDecoder().decode(bytes));
  const signature = await signBytes(keys.privateKey, decoded.messageBytes);
  const signed: Transaction = {
    ...decoded,
    signatures: { ...decoded.signatures, [wallet]: signature },
  };
  return Uint8Array.from(getTransactionEncoder().encode(signed));
}
