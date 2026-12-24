import type { LedgerEntry } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { TransactionRead } from '@/features/chain/server/server-history';
import { addressOf } from '@/server/test/support/test-wallet';
import { createChainCaches } from '../chain-reads';
import { FIRST_PAGE } from '../cursor';
import { loadActivity, type ActivityStore } from '../load-activity';
import { fakeChain, info, sigOf, transaction } from './fixtures';

const WALLET = addressOf(1);
const POOL = addressOf(2);
const USDC = TOKENS.USDC.mint;
const LANDED = 1_765_190_000;
/** The transaction's ID, and the wallet's own signature in it where Jupiter pays the fee and signs first. */
const ID = sigOf('jupiter');
const OWN = sigOf('wallet');

/** 15 USDC out and 0.1 SOL in, signed by `signatures`: the first is who paid the fee. */
function swapped(signatures: readonly string[]): TransactionRead {
  const jupiterPays = signatures.length > 1;
  const payer = jupiterPays ? addressOf(3) : WALLET;
  const token = (index: number, owner: string, amount: bigint) => ({
    accountIndex: index,
    mint: USDC,
    owner,
    amount,
  });
  return {
    kind: 'found',
    transaction: transaction({
      accounts: [payer, jupiterPays ? WALLET : addressOf(3), addressOf(4), addressOf(5)],
      signerCount: signatures.length,
      signatures,
      preBalances: [1_000_000_000n, 1_000_000_000n, 1n, 1n],
      postBalances: jupiterPays
        ? [999_990_000n, 1_100_000_000n, 1n, 1n]
        : [1_099_995_000n, 1_000_000_000n, 1n, 1n],
      preTokenBalances: [token(2, WALLET, 20_000_000n), token(3, POOL, 0n)],
      postTokenBalances: [token(2, WALLET, 5_000_000n), token(3, POOL, 15_000_000n)],
    }),
  };
}

/** The swap as the server records it once it has read its amounts back. */
const RECORDED: LedgerEntry = {
  id: '7f9f2f4e-5b1f-4a51-9d0c-0a4c5d4b9a11',
  signature: ID,
  kind: 'swap',
  proposalId: null,
  status: 'finalized',
  finalizedSlot: '900',
  feeLamports: '5000',
  valuation: null,
  movements: [
    { direction: 'out', mint: USDC, amount: '15000000', usdPrice: null, fiatValue: null },
    {
      direction: 'in',
      mint: TOKENS.SOL.mint,
      amount: '100000000',
      usdPrice: null,
      fiatValue: null,
    },
  ],
  createdAt: new Date((LANDED + 2) * 1000),
  statusChangedAt: new Date((LANDED + 2) * 1000),
};

const MOMENTS = ['swaps', 'signatures', 'transaction', 'page'] as const;
type Moment = (typeof MOMENTS)[number] | 'before' | 'never';

/** Loads the first page while the server records the swap just before `moment`'s read, or not at all. */
async function loadWhile(moment: Moment, signatures: readonly string[]) {
  let recorded = moment === 'before';
  const reading = (now: Moment) => {
    if (now === moment) recorded = true;
  };
  const store: ActivityStore = {
    submittedSwaps: () => {
      reading('swaps');
      return Promise.resolve(recorded ? [] : [signatures.at(-1) ?? '']);
    },
    ledgerSignaturesAmong: (among) => {
      reading('signatures');
      return Promise.resolve(recorded ? among.filter((each) => each === ID) : []);
    },
    ledgerPage: () => {
      reading('page');
      return Promise.resolve(recorded ? [RECORDED] : []);
    },
    sendRecipients: () => Promise.resolve([]),
  };
  const listed = fakeChain(
    { [WALLET]: [info('jupiter', 900, LANDED)] },
    new Map([[ID, swapped(signatures)]]),
  );
  const chain = {
    ...listed,
    transaction: (signature: string) => {
      reading('transaction');
      return listed.transaction(signature);
    },
  };
  const deps = { store, chain, caches: createChainCaches(), log: () => undefined };
  return loadActivity(WALLET, FIRST_PAGE, deps);
}

describe('a swap the server is still recording', () => {
  it.each([
    ['the wallet paid for', [ID]],
    ['Jupiter paid for', [ID, OWN]],
  ])('%s is listed once as a swap, whenever its record is written', async (_who, signatures) => {
    for (const moment of ['before', ...MOMENTS, 'never'] as const) {
      const { entries, chain } = await loadWhile(moment, signatures);
      expect(chain, moment).toBe('ok');
      expect(
        entries.map((entry) => [entry.signature, entry.kind, entry.counterparty]),
        moment,
      ).toEqual([[ID, 'swap', null]]);
      expect(entries[0]?.source, moment).toBe(moment === 'never' ? 'chain' : 'ledger');
    }
  });

  it('has the amounts the chain read, both ways, and the fee only when the wallet paid it', async () => {
    const [paid] = (await loadWhile('never', [ID])).entries;
    expect(paid).toMatchObject({
      status: 'finalized',
      failure: null,
      currency: null,
      feeLamports: '5000',
    });
    // What was given first, though the chain's own list starts with SOL.
    const legs = [
      { direction: 'out', token: 'USDC', amount: '15000000', valueThen: null },
      { direction: 'in', token: 'SOL', amount: '100000000', valueThen: null },
    ];
    expect(paid?.legs).toEqual(legs);
    const [free] = (await loadWhile('never', [ID, OWN])).entries;
    expect(free?.legs).toEqual(legs);
    expect(free?.feeLamports).toBeNull();
  });
});
