import {
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  getAddressDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  type Address,
  type Blockhash,
  type SignatureBytes,
  type Transaction,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { throwawayWallet } from '@/features/signing/test/checked-send';
import { allowanceJournal } from '../gate/journal';
import {
  consumePermit,
  issuePermit,
  readSignedPermit,
  takeForBroadcast,
  unsignedWire,
  type AllowancePermit,
} from '../gate/permit';
import { submitAllowance } from '../gate/submit';
import { memoryDatabase } from './memory';

/**
 * The permit on its own: what a wallet can hand back for it, one lie at a
 * time. Each case here is refused by exactly one rule, so each rule has a
 * test that fails without it.
 */

const CONFIG = getAddressDecoder().decode(new Uint8Array(32).fill(7));
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr' as Address;

interface Wallet {
  readonly keys: CryptoKeyPair;
  readonly address: Address;
}

/** A transaction `wallet` pays for; `seed` makes it a different one. A second signer, if named. */
function transactionOf(wallet: Wallet, seed: number, second?: Address): Transaction {
  const blockhash = getAddressDecoder().decode(
    new Uint8Array(32).fill(seed),
  ) as unknown as Blockhash;
  return compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (message) => setTransactionMessageFeePayer(wallet.address, message),
      (message) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash, lastValidBlockHeight: 100n },
          message,
        ),
      (message) =>
        appendTransactionMessageInstruction(
          {
            programAddress: MEMO,
            accounts: second === undefined ? [] : [{ address: second, role: 2 }],
            data: new Uint8Array([seed]),
          },
          message,
        ),
    ),
  );
}

function bytesOf(transaction: Transaction): Uint8Array {
  return Uint8Array.from(getTransactionEncoder().encode(transaction));
}

async function signedBy(
  transaction: Transaction,
  ...wallets: readonly Wallet[]
): Promise<Uint8Array> {
  const signatures: Record<Address, SignatureBytes | null> = { ...transaction.signatures };
  for (const wallet of wallets) {
    signatures[wallet.address] = await signBytes(wallet.keys.privateKey, transaction.messageBytes);
  }
  return bytesOf({ ...transaction, signatures });
}

function permitFor(wallet: Wallet, transaction: Transaction): AllowancePermit {
  return issuePermit({
    summary: {
      operation: 'stop',
      config: CONFIG,
      signer: wallet.address,
      observed: {} as AllowancePermit['summary']['observed'],
      feeLamports: 5_000n,
      leftBehind: [],
      stuck: [],
      staleAtMs: 10,
      removedRoleIds: [1],
      remainingRoleIds: [],
      rentTo: wallet.address,
      continues: false,
    },
    wire: bytesOf(transaction),
    messageBytes: Uint8Array.from(transaction.messageBytes),
    operation: 'stop',
    signer: wallet.address,
    config: CONFIG,
    now: () => 0,
    mintedAtMs: 0,
    lastValidBlockHeight: 100n,
  });
}

describe('a permit', () => {
  it('keeps its unsigned bytes until it is consumed, and hands out copies', async () => {
    const wallet = await throwawayWallet();
    const transaction = transactionOf(wallet, 1);
    const permit = permitFor(wallet, transaction);
    expect(unsignedWire(permit)).toBeNull();
    expect(consumePermit(permit, wallet.address)).toBe(true);
    unsignedWire(permit)?.fill(0);
    expect(unsignedWire(permit)).toEqual(bytesOf(transaction));
  });

  it('accepts the approved transaction, signed by its wallet', async () => {
    const wallet = await throwawayWallet();
    const transaction = transactionOf(wallet, 1);
    const signed = await readSignedPermit(
      permitFor(wallet, transaction),
      await signedBy(transaction, wallet),
    );
    expect(signed?.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
  });

  it('refuses another transaction the same wallet really signed', async () => {
    const wallet = await throwawayWallet();
    const permit = permitFor(wallet, transactionOf(wallet, 1));
    const other = await signedBy(transactionOf(wallet, 2), wallet);
    expect(await readSignedPermit(permit, other)).toBeNull();
  });

  it('refuses a signature that is not over the approved transaction', async () => {
    const wallet = await throwawayWallet();
    const transaction = transactionOf(wallet, 1);
    const elsewhere = await signBytes(
      wallet.keys.privateKey,
      transactionOf(wallet, 2).messageBytes,
    );
    const forged = bytesOf({ ...transaction, signatures: { [wallet.address]: elsewhere } });
    expect(await readSignedPermit(permitFor(wallet, transaction), forged)).toBeNull();
  });

  it('refuses a signature in anyone else’s place', async () => {
    const wallet = await throwawayWallet();
    const second = await throwawayWallet();
    const transaction = transactionOf(wallet, 1, second.address);
    const permit = permitFor(wallet, transaction);
    expect(await readSignedPermit(permit, await signedBy(transaction, wallet))).not.toBeNull();
    expect(await readSignedPermit(permit, await signedBy(transaction, wallet, second))).toBeNull();
  });

  it('refuses bytes that are not a transaction, and one nobody signed', async () => {
    const wallet = await throwawayWallet();
    const transaction = transactionOf(wallet, 1);
    const permit = permitFor(wallet, transaction);
    expect(await readSignedPermit(permit, new Uint8Array([1, 2, 3]))).toBeNull();
    expect(await readSignedPermit(permit, bytesOf(transaction))).toBeNull();
  });

  it('can be broadcast once', async () => {
    const wallet = await throwawayWallet();
    const permit = permitFor(wallet, transactionOf(wallet, 1));
    expect(takeForBroadcast(permit)).toMatchObject({ operation: 'stop', config: CONFIG });
    expect(takeForBroadcast(permit)).toBe('already_sent');
  });
});

describe('submitting', () => {
  async function submit(permit: AllowancePermit, signed: Uint8Array) {
    let sends = 0;
    const result = await submitAllowance({
      permit,
      signed,
      userId: 'user',
      chain: {
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true, value: 'the node’s own word' });
        },
      },
      journal: allowanceJournal(() => memoryDatabase().factory),
    });
    return { result, sends };
  }

  it('sends nothing for a permit the gate never minted', async () => {
    const wallet = await throwawayWallet();
    const transaction = transactionOf(wallet, 1);
    const copy = { summary: permitFor(wallet, transaction).summary };
    const { result, sends } = await submit(copy, await signedBy(transaction, wallet));
    expect(result).toEqual({ ok: false, code: 'not_checked' });
    expect(sends).toBe(0);
  });

  it('sends nothing when what came back is not what was approved', async () => {
    const wallet = await throwawayWallet();
    const permit = permitFor(wallet, transactionOf(wallet, 1));
    const { result, sends } = await submit(
      permit,
      await signedBy(transactionOf(wallet, 2), wallet),
    );
    expect(result).toEqual({ ok: false, code: 'changed_after_signing' });
    expect(sends).toBe(0);
  });

  it('sends once, and names the signature that was verified', async () => {
    const wallet = await throwawayWallet();
    const transaction = transactionOf(wallet, 1);
    const permit = permitFor(wallet, transaction);
    const signed = await signedBy(transaction, wallet);
    const first = await submit(permit, signed);
    expect(first.sends).toBe(1);
    const verified = await readSignedPermit(permit, signed);
    expect(first.result).toMatchObject({ ok: true, sent: { signature: verified?.signature } });
    const second = await submit(permit, signed);
    expect(second).toEqual({ result: { ok: false, code: 'already_sent' }, sends: 0 });
  });
});
