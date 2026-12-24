import { getBase58Decoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { addressOf } from '@/server/test/support/test-wallet';
import { transactionForHistory, type TransactionRead } from '../server-history';
import {
  answeringFetch,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  transactionAnswer,
  v1Config,
  type AnswerParts,
} from './history-answers';
import { lookupPayout, solTransfer, sweep, tokenTransfer } from './transfers';

/**
 * Reading each transaction version, from answers in the shapes mainnet
 * gave on 8 Dec 2026 (history-answers.ts). Every address is made up.
 */

const SIGNATURE = getBase58Decoder().decode(new Uint8Array(64).fill(9));
const PAYER = addressOf(1);
const RECIPIENT = addressOf(2);
const PROGRAM = addressOf(3);
const TABLE = addressOf(4);
const VAULT = addressOf(5);
const BYSTANDER = addressOf(6);
const PAYER_USDC = addressOf(11);
const RECIPIENT_USDC = addressOf(12);
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** The reader's verdict on `parts`, from a node that honours the version limit, or one that doesn't. */
function read(parts: AnswerParts, honoursLimit = true): Promise<TransactionRead> {
  const fetch = answeringFetch(new Map([[SIGNATURE, transactionAnswer(parts)]]), honoursLimit);
  return transactionForHistory(
    { apiKey: '00000000-0000-4000-8000-00000000beef', fetch },
    SIGNATURE,
  );
}

const transfer = (version = '1', priorityFee?: bigint) =>
  solTransfer({
    version,
    signature: SIGNATURE,
    from: PAYER,
    to: RECIPIENT,
    lamports: 1_000n,
    ...(priorityFee === undefined ? {} : { priorityFee }),
  });

const payout = (version: string) =>
  lookupPayout({
    version,
    signature: SIGNATURE,
    payer: PAYER,
    program: PROGRAM,
    table: TABLE,
    to: RECIPIENT,
    vault: VAULT,
    bystander: BYSTANDER,
    lamports: 2_000_000n,
  });

describe('transactionForHistory: version 1', () => {
  it('reads a v1 transfer: its keys are every account, the first signs and pays', async () => {
    expect(await read(transfer())).toEqual({
      kind: 'found',
      transaction: {
        slot: 479_040_737n,
        failed: false,
        fee: 5_000n,
        accounts: [PAYER, RECIPIENT, SYSTEM_PROGRAM],
        signerCount: 1,
        signatures: [SIGNATURE],
        preBalances: [15_362_671_646n, 1_136_295n, 1n],
        postBalances: [15_362_665_646n, 1_137_295n, 1n],
        preTokenBalances: [],
        postTokenBalances: [],
      },
    });
  });

  it('reads the fee whole: 5,000 a signature plus the priority fee its config names', async () => {
    const read1 = await read(transfer('1', 10_000n));
    expect(read1.kind === 'found' ? read1.transaction.fee : null).toBe(15_000n);
  });

  it('reads v1 token balances by index and owner, a closed account having no balance after', async () => {
    const parts = sweep({
      signature: SIGNATURE,
      from: { account: PAYER_USDC, owner: PAYER, before: 1_167_135_401n },
      to: { account: RECIPIENT_USDC, owner: RECIPIENT, before: 38_135_497_471n },
      program: PROGRAM,
      mint: USDC,
    });
    const answer = await read(parts);
    expect(answer.kind).toBe('found');
    if (answer.kind !== 'found') return;
    expect(answer.transaction.accounts).toEqual([
      PAYER,
      RECIPIENT,
      PAYER_USDC,
      RECIPIENT_USDC,
      PROGRAM,
      SYSTEM_PROGRAM,
      TOKEN_PROGRAM,
    ]);
    expect(answer.transaction.fee).toBe(10_310n);
    expect(answer.transaction.preTokenBalances).toEqual([
      { accountIndex: 2, mint: USDC, owner: PAYER, amount: 1_167_135_401n },
      { accountIndex: 3, mint: USDC, owner: RECIPIENT, amount: 38_135_497_471n },
    ]);
    expect(answer.transaction.postTokenBalances).toEqual([
      { accountIndex: 3, mint: USDC, owner: RECIPIENT, amount: 39_302_632_872n },
    ]);
  });

  it('refuses a v1 answer with loaded addresses: v1 has no lookup tables', async () => {
    // Read as v0, these would put RECIPIENT, VAULT and BYSTANDER after the keys.
    const loadedOnly = { ...payout('1'), lookups: null };
    expect(await read(loadedOnly)).toEqual({ kind: 'unreadable' });
    expect(await read(payout('1'))).toEqual({ kind: 'unreadable' });
  });

  it('refuses a v1 answer whose message has lookup tables, even with nothing loaded', async () => {
    const lookups = `[{"accountKey":"${TABLE}","readonlyIndexes":[],"writableIndexes":[0]}]`;
    expect(await read({ ...transfer(), lookups })).toEqual({ kind: 'unreadable' });
    expect(await read({ ...transfer(), lookups: '[]' })).toEqual({ kind: 'unreadable' });
  });

  it('refuses a v1 answer without the transactionConfig every v1 message has', async () => {
    expect(await read({ ...transfer(), config: null })).toEqual({ kind: 'unreadable' });
  });
});

describe('transactionForHistory: by version', () => {
  it('counts a version it doesn’t know, or none, as unreadable', async () => {
    // A node refuses a version above the limit asked for (-32015); one that
    // returns it anyway, or writes the version oddly, is not believed either.
    // Each message is one its own version reads, with only `version` changed.
    const v1Message = { ...transfer(), config: v1Config() };
    const v0Message = payout('0');
    expect((await read(v1Message)).kind).toBe('found');
    expect((await read(v0Message)).kind).toBe('found');
    for (const honoursLimit of [true, false]) {
      for (const version of ['2', '255', '"1"', '"v1"', 'null', null]) {
        expect(await read({ ...v1Message, version }, honoursLimit)).toEqual({
          kind: 'unreadable',
        });
        expect(await read({ ...v0Message, version }, honoursLimit)).toEqual({
          kind: 'unreadable',
        });
      }
    }
  });

  it('reads one transfer the same in legacy, v0 and v1', async () => {
    const reads = await Promise.all(
      ['"legacy"', '0', '1'].map((version) => read(transfer(version))),
    );
    expect(reads[0]?.kind).toBe('found');
    expect(reads[1]).toEqual(reads[0]);
    expect(reads[2]).toEqual(reads[0]);
  });

  it('orders a v0 transaction’s accounts as balances do: keys, loaded writable, loaded read-only', async () => {
    const answer = await read(payout('0'));
    expect(answer.kind === 'found' ? answer.transaction.accounts : null).toEqual([
      PAYER,
      PROGRAM,
      RECIPIENT,
      VAULT,
      BYSTANDER,
    ]);
  });

  it('refuses a header claiming more signers than keys, so a loaded address never signs', async () => {
    // Three signers over two keys would make RECIPIENT, loaded from the table, a signer.
    expect(await read({ ...payout('0'), header: [3, 0, 1] })).toEqual({ kind: 'unreadable' });
    expect(await read({ ...transfer(), header: [4, 0, 1] })).toEqual({ kind: 'unreadable' });
  });

  it('refuses balances that don’t match the accounts, in any version', async () => {
    const short = (parts: AnswerParts) => ({ ...parts, lamports: parts.lamports.slice(1) });
    expect(await read(short(transfer('1')))).toEqual({ kind: 'unreadable' });
    expect(await read(short(payout('0')))).toEqual({ kind: 'unreadable' });
    // A token balance past the last account.
    const pastEnd = tokenTransfer({
      signature: SIGNATURE,
      authority: PAYER,
      source: { account: PAYER_USDC, owner: PAYER, before: 5n },
      destination: { account: RECIPIENT_USDC, owner: RECIPIENT, before: 0n },
      mint: USDC,
      decimals: 6,
      amount: 5n,
    });
    const tokens = pastEnd.postTokens ?? [];
    const moved = tokens.map((each) => ({ ...each, index: each.index === 2 ? 5 : each.index }));
    expect((await read(pastEnd)).kind).toBe('found');
    expect(await read({ ...pastEnd, postTokens: moved })).toEqual({ kind: 'unreadable' });
  });

  it('refuses a token account listed twice before or after, which would count it twice', async () => {
    for (const version of ['"legacy"', '0', '1']) {
      const usdc = tokenTransfer({
        version,
        signature: SIGNATURE,
        authority: PAYER,
        source: { account: PAYER_USDC, owner: PAYER, before: 5_000_000n },
        destination: { account: RECIPIENT_USDC, owner: RECIPIENT, before: 0n },
        mint: USDC,
        decimals: 6,
        amount: 1_000_000n,
      });
      const twice = (list: AnswerParts['postTokens']) => [
        ...(list ?? []),
        ...(list ?? []).slice(1),
      ];
      expect((await read(usdc)).kind).toBe('found');
      expect(await read({ ...usdc, postTokens: twice(usdc.postTokens) })).toEqual({
        kind: 'unreadable',
      });
      expect(await read({ ...usdc, preTokens: twice(usdc.preTokens) })).toEqual({
        kind: 'unreadable',
      });
    }
  });
});
