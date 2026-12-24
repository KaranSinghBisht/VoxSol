import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { transactionForHistory } from '@/features/chain/server/server-history';
import {
  answeringFetch,
  transactionAnswer,
  type AnswerParts,
} from '@/features/chain/server/test/history-answers';
import {
  lookupPayout,
  solTransfer,
  sweep,
  tokenTransfer,
} from '@/features/chain/server/test/transfers';
import { addressOf } from '@/server/test/support/test-wallet';
import { activityRows } from '../../activity-view';
import { maskAddress } from '../../counterparty';
import {
  createChainCaches,
  readBuffers,
  readVerdicts,
  signaturesByAge,
  type ActivityChain,
} from '../chain-reads';
import { FIRST_PAGE, type ChainPositions } from '../cursor';
import { mergeActivity } from '../merge';
import { accountsOf } from '../own-accounts';
import { fakeChain, info, sigOf } from './fixtures';

/**
 * Activity over version 1 transactions, from the node's raw answer to the
 * rows the browser shows: getTransaction's JSON (in the shapes mainnet gave
 * on 8 Dec 2026, features/chain/server/test/history-answers.ts), the
 * server's reader, the classifier, the merge, and the dust and link rules.
 */

const WALLET = addressOf(1);
const STRANGER = addressOf(2);
const OTHER = addressOf(3);
const DELEGATE = addressOf(4);
const MOM = addressOf(7);
const PROGRAM = addressOf(8);
const TABLE = addressOf(9);
const VAULT = addressOf(10);
const WALLET_USDC = addressOf(11);
const STRANGER_USDC = addressOf(12);
const OTHER_USDC = addressOf(13);
const SCAM_MINT = addressOf(99);
const USDC = TOKENS.USDC.mint;
const BOOK = [{ name: 'Mom', address: MOM }];

/** The answer with its signers' signatures: the first is the transaction's ID. */
function signedAs(label: string, parts: AnswerParts): AnswerParts {
  const signatures = parts.signatures.map((_, i) =>
    sigOf(i === 0 ? label : `${label} ${String(i)}`),
  );
  return { ...parts, signatures };
}

/**
 * One first page over these answers, newest first, each under the
 * signature of its label: the wallet's list names them all.
 */
async function page(answers: readonly (readonly [string, AnswerParts])[]) {
  const results = new Map(
    answers.map(([label, parts]) => [sigOf(label), transactionAnswer(signedAs(label, parts))]),
  );
  const fetch = answeringFetch(results);
  const list = answers.map(([label], i) => info(label, 1_000 - i, 1_796_743_352 - i));
  const lists = fakeChain({ [WALLET]: list });
  const chain: ActivityChain = {
    accounts: (addresses) => lists.accounts(addresses),
    signatures: (account, at) => lists.signatures(account, at),
    transaction: (signature) => transactionForHistory({ apiKey: 'k', fetch }, signature),
  };
  const caches = createChainCaches();
  const positions = FIRST_PAGE.chain as ChainPositions;
  const own = await accountsOf(WALLET, []);
  const buffers = await readBuffers(chain, caches, own.lists, positions);
  const request = { own, inLedger: new Set<string>(), swaps: new Set<string>() };
  const { verdicts } = await readVerdicts(chain, caches, signaturesByAge(buffers), request);
  const ledger = { items: [], exhausted: true };
  const merged = mergeActivity({ cursor: FIRST_PAGE, ledger, chain: buffers, verdicts, limit: 20 });
  expect(merged.stoppedUnread).toBe(false);
  return { merged, rows: activityRows(merged.entries, BOOK) };
}

const solTo = (from: string, to: string, lamports: bigint, version = '1') =>
  solTransfer({ version, signature: 'unused', from, to, lamports });

function usdcTo(amount: bigint, mint = USDC) {
  return tokenTransfer({
    signature: 'unused',
    authority: STRANGER,
    source: { account: STRANGER_USDC, owner: STRANGER, before: 50_000_000n },
    destination: { account: WALLET_USDC, owner: WALLET, before: 7n },
    mint,
    decimals: 6,
    amount,
  });
}

const legs = (direction: 'in' | 'out', token: 'SOL' | 'USDC', amount: string) => [
  { direction, token, amount, valueThen: null },
];

describe('Activity over version 1: receives', () => {
  it('lists a v1 SOL receive from a stranger, masked and with no explorer link', async () => {
    const { merged, rows } = await page([['sol', solTo(STRANGER, WALLET, 2_000_000n)]]);
    expect(merged.entries).toEqual([
      expect.objectContaining({
        signature: sigOf('sol'),
        kind: 'receive',
        legs: legs('in', 'SOL', '2000000'),
        counterparty: STRANGER,
        feeLamports: null,
      }),
    ]);
    expect(rows.shown.map((row) => [row.counterparty, row.link])).toEqual([
      [{ kind: 'unknown', masked: maskAddress(STRANGER), lookalikeOf: null }, null],
    ]);
  });

  it('lists a v1 token receive, and the sweep observed on mainnet', async () => {
    const swept = sweep({
      signature: 'unused',
      from: { account: STRANGER_USDC, owner: STRANGER, before: 1_167_135_401n },
      to: { account: WALLET_USDC, owner: WALLET, before: 38_135_497_471n },
      program: PROGRAM,
      mint: USDC,
    });
    const { merged, rows } = await page([
      ['usdc', usdcTo(1_500_000n)],
      ['sweep', swept],
    ]);
    expect(
      merged.entries.map(({ kind, legs: each, counterparty }) => [kind, each, counterparty]),
    ).toEqual([
      ['receive', legs('in', 'USDC', '1500000'), STRANGER],
      // SOL came from two accounts (the payer, the closed token account), USDC from one: no single sender.
      ['receive', [...legs('in', 'SOL', '2488440'), ...legs('in', 'USDC', '1167135401')], null],
    ]);
    expect(rows.shown).toHaveLength(2);
    expect(rows.shown.every((row) => row.link === null)).toBe(true);
  });

  it('hides v1 dust from a stranger (1,000 lamports, as observed), never from a contact', async () => {
    const { rows } = await page([
      ['dust', solTo(STRANGER, WALLET, 1_000n)],
      ['zero', usdcTo(0n)],
      ['mom', solTo(MOM, WALLET, 1_000n)],
    ]);
    expect(rows.hidden.map((row) => row.entry.signature)).toEqual([sigOf('dust'), sigOf('zero')]);
    expect(rows.hidden.every((row) => row.link === null)).toBe(true);
    expect(rows.shown.map((row) => [row.entry.signature, row.counterparty])).toEqual([
      [sigOf('mom'), { kind: 'contact', name: 'Mom' }],
    ]);
  });

  it('skips a v1 transfer of a token outside the beta, whatever it calls itself', async () => {
    // Only the mint counts: a token named USDC with another mint is not USDC.
    const { merged } = await page([['scam', usdcTo(5_000_000n, SCAM_MINT)]]);
    expect(merged.entries).toEqual([]);
    expect(merged.otherTokensSkipped).toBe(1);
  });
});

describe('Activity over version 1: what left the wallet outside VoxSol', () => {
  it('lists a v1 send the wallet signed, its whole fee (priority fee too) apart', async () => {
    const sent = solTransfer({
      signature: 'unused',
      from: WALLET,
      to: OTHER,
      lamports: 1_000_000n,
      priorityFee: 10_000n,
    });
    const { merged, rows } = await page([['sent', sent]]);
    expect(merged.entries).toEqual([
      expect.objectContaining({
        kind: 'outside',
        legs: legs('out', 'SOL', '1000000'),
        counterparty: OTHER,
        feeLamports: '15000',
      }),
    ]);
    expect(rows.shown[0]?.link).toContain(sigOf('sent'));
  });

  it('lists a v1 drain by a delegate the wallet never signed, however small', async () => {
    const drain = (amount: bigint) =>
      tokenTransfer({
        signature: 'unused',
        authority: DELEGATE,
        source: { account: WALLET_USDC, owner: WALLET, before: 10_000_000n },
        destination: { account: OTHER_USDC, owner: OTHER, before: 0n },
        mint: USDC,
        decimals: 6,
        amount,
      });
    const { merged, rows } = await page([
      ['drain', drain(10_000_000n)],
      ['crumb', drain(1n)],
    ]);
    expect(
      merged.entries.map(({ kind, legs: each, counterparty, feeLamports }) => [
        kind,
        each,
        counterparty,
        feeLamports,
      ]),
    ).toEqual([
      ['outside', legs('out', 'USDC', '10000000'), OTHER, null],
      ['outside', legs('out', 'USDC', '1'), OTHER, null],
    ]);
    expect(rows.hidden).toEqual([]);
    expect(rows.shown.every((row) => row.link !== null)).toBe(true);
  });
});

describe('Activity over version 1: lookup tables and versions', () => {
  const payout = (version: string) =>
    lookupPayout({
      version,
      signature: 'unused',
      payer: OTHER,
      program: PROGRAM,
      table: TABLE,
      to: WALLET,
      vault: VAULT,
      bystander: MOM,
      lamports: 2_000_000n,
    });

  it('maps a v0 transaction’s loaded accounts in order: the vault paid, not the contact it names', async () => {
    // Read in another order, Mom (loaded read-only) would seem to receive and the wallet to pay.
    const { merged, rows } = await page([['v0', payout('0')]]);
    expect(merged.entries).toEqual([
      expect.objectContaining({
        kind: 'receive',
        legs: legs('in', 'SOL', '2000000'),
        counterparty: VAULT,
      }),
    ]);
    expect(rows.shown.map((row) => [row.counterparty, row.link])).toEqual([
      [{ kind: 'unknown', masked: maskAddress(VAULT), lookalikeOf: null }, null],
    ]);
  });

  it('counts as unreadable a v1 answer carrying lookups, which v1 can’t have', async () => {
    const { merged, rows } = await page([
      ['loaded', payout('1')],
      ['loaded-only', { ...payout('1'), lookups: null }],
    ]);
    expect(merged.entries).toEqual([]);
    expect(merged.unreadableSkipped).toBe(2);
    expect([...rows.shown, ...rows.hidden]).toEqual([]);
  });

  it('counts a version it doesn’t know, or none, as unreadable', async () => {
    const receive = solTo(STRANGER, WALLET, 2_000_000n);
    const { merged } = await page([
      ['v2', { ...receive, version: '2' }],
      ['none', { ...receive, version: null }],
    ]);
    expect(merged.entries).toEqual([]);
    expect(merged.unreadableSkipped).toBe(2);
  });

  it('lists legacy and v0 transactions exactly as v1 ones', async () => {
    const listed = await Promise.all(
      ['"legacy"', '0', '1'].map(async (version) => {
        const { merged } = await page([
          ['in', solTo(STRANGER, WALLET, 2_000_000n, version)],
          ['out', solTo(WALLET, OTHER, 1_000_000n, version)],
        ]);
        return merged.entries.map(({ kind, legs: each, counterparty, feeLamports }) => ({
          kind,
          each,
          counterparty,
          feeLamports,
        }));
      }),
    );
    expect(listed[0]).toEqual([
      {
        kind: 'receive',
        each: legs('in', 'SOL', '2000000'),
        counterparty: STRANGER,
        feeLamports: null,
      },
      {
        kind: 'outside',
        each: legs('out', 'SOL', '1000000'),
        counterparty: OTHER,
        feeLamports: '5000',
      },
    ]);
    expect(listed[1]).toEqual(listed[0]);
    expect(listed[2]).toEqual(listed[0]);
  });
});
