import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NewLedgerEntry } from '../src/ledger/ledger-input.ts';
import {
  getLedgerEntry,
  listLedger,
  markLedgerFailed,
  markLedgerFinalized,
  recordLedgerEntry,
} from '../src/ledger/ledger.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  minutesAfter,
  newUser,
  signature,
  SOL_MINT,
  swapProposal,
  T0,
  USDC_MINT,
} from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function swapEntry(label: string, proposalId: string | null): NewLedgerEntry {
  return {
    signature: signature(label),
    kind: 'swap',
    proposalId,
    status: 'submitted',
    finalizedSlot: null,
    feeLamports: '5000',
    valuation: { currency: 'INR', usdRate: '84.125' },
    movements: [
      {
        direction: 'out',
        mint: SOL_MINT,
        amount: '500000000',
        usdPrice: '142.37',
        fiatValue: '5988.4',
      },
      { direction: 'in', mint: USDC_MINT, amount: '71185000', usdPrice: '1', fiatValue: '5988.43' },
    ],
  };
}

function receiveEntry(label: string, amount: string): NewLedgerEntry {
  return {
    signature: signature(label),
    kind: 'receive',
    proposalId: null,
    status: 'finalized',
    finalizedSlot: '312345678',
    feeLamports: null,
    valuation: null,
    movements: [{ direction: 'in', mint: USDC_MINT, amount, usdPrice: null, fiatValue: null }],
  };
}

describe('recordLedgerEntry', () => {
  it('records a swap with its movements, amounts and values exactly as given', async () => {
    const user = await newUser(database.app);
    const proposal = await createProposal(database.app, user.id, swapProposal(), T0);
    const { created, entry } = await recordLedgerEntry(
      database.app,
      user.id,
      swapEntry('swap-1', proposal.id),
      T0,
    );
    expect(created).toBe(true);
    expect(entry).toMatchObject({
      signature: signature('swap-1'),
      kind: 'swap',
      proposalId: proposal.id,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: { currency: 'INR', usdRate: '84.125' },
      movements: swapEntry('swap-1', null).movements,
      createdAt: T0,
    });
  });

  it('keeps every digit of a u64 amount', async () => {
    const user = await newUser(database.app);
    const { entry } = await recordLedgerEntry(
      database.app,
      user.id,
      receiveEntry('max', '18446744073709551615'),
      T0,
    );
    expect(entry.movements[0]?.amount).toBe('18446744073709551615');
    expect(entry.finalizedSlot).toBe('312345678');
  });

  it('records a retried signature once, and says so', async () => {
    const user = await newUser(database.app);
    const first = await recordLedgerEntry(database.app, user.id, receiveEntry('retry', '1000'), T0);
    const again = await recordLedgerEntry(
      database.app,
      user.id,
      receiveEntry('retry', '999'),
      minutesAfter(T0, 1),
    );
    expect(again.created).toBe(false);
    expect(again.entry).toEqual(first.entry);
    expect(await listLedger(database.app, user.id, { limit: 10 })).toHaveLength(1);
  });

  it('lets a send in one ledger be a receive in another', async () => {
    const [sender, receiver] = [await newUser(database.app), await newUser(database.app)];
    const send: NewLedgerEntry = {
      ...receiveEntry('between-us', '1500000'),
      kind: 'send',
      movements: [
        { direction: 'out', mint: USDC_MINT, amount: '1500000', usdPrice: null, fiatValue: null },
      ],
    };
    expect((await recordLedgerEntry(database.app, sender.id, send, T0)).created).toBe(true);
    expect(
      (
        await recordLedgerEntry(
          database.app,
          receiver.id,
          receiveEntry('between-us', '1500000'),
          T0,
        )
      ).created,
    ).toBe(true);
  });

  it("refuses another user's proposal, and malformed entries", async () => {
    const [user, other] = [await newUser(database.app), await newUser(database.app)];
    const theirs = await createProposal(database.app, other.id, swapProposal(), T0);
    await expectDbError(
      recordLedgerEntry(database.app, user.id, swapEntry('stolen', theirs.id), T0),
      'proposal_not_found',
    );
    const good = swapEntry('bad', null);
    const bad: unknown[] = [
      { ...good, movements: [] },
      { ...good, status: 'finalized' },
      { ...good, kind: 'receive' },
      { ...receiveEntry('r', '1'), proposalId: theirs.id },
      { ...good, valuation: null },
      { ...good, movements: [{ ...good.movements[0], amount: 1.5 }, good.movements[1]] },
      { ...good, movements: [{ ...good.movements[0], usdPrice: '1e3' }, good.movements[1]] },
      { ...good, valuation: { currency: 'INR', usdRate: '0' } },
      { ...good, signature: 'not-a-signature' },
    ];
    for (const entry of bad) {
      await expectDbError(
        recordLedgerEntry(database.app, user.id, entry as never, T0),
        'invalid_input',
      );
    }
  });
});

describe('ledger status', () => {
  it('moves submitted to finalized with its slot, or to failed, and nowhere else', async () => {
    const user = await newUser(database.app);
    await recordLedgerEntry(database.app, user.id, swapEntry('to-final', null), T0);
    const done = await markLedgerFinalized(
      database.app,
      user.id,
      signature('to-final'),
      '312345999',
      minutesAfter(T0, 1),
    );
    expect([done.status, done.finalizedSlot, done.statusChangedAt]).toEqual([
      'finalized',
      '312345999',
      minutesAfter(T0, 1),
    ]);
    await expectDbError(
      markLedgerFailed(database.app, user.id, signature('to-final'), minutesAfter(T0, 2)),
      'invalid_transition',
    );

    await recordLedgerEntry(database.app, user.id, swapEntry('to-fail', null), T0);
    expect((await markLedgerFailed(database.app, user.id, signature('to-fail'), T0)).status).toBe(
      'failed',
    );
    await expectDbError(
      markLedgerFinalized(database.app, user.id, signature('to-fail'), '1', T0),
      'invalid_transition',
    );
    await expectDbError(
      markLedgerFailed(database.app, user.id, signature('nothing'), T0),
      'ledger_entry_not_found',
    );
  });
});

describe('reading the ledger', () => {
  it('lists newest first, a page at a time', async () => {
    const user = await newUser(database.app);
    for (let i = 0; i < 3; i += 1) {
      await recordLedgerEntry(
        database.app,
        user.id,
        receiveEntry(`page-${String(i)}`, '1'),
        minutesAfter(T0, i),
      );
    }
    const first = await listLedger(database.app, user.id, { limit: 2 });
    expect(first.map((entry) => entry.signature)).toEqual([
      signature('page-2'),
      signature('page-1'),
    ]);
    const next = await listLedger(database.app, user.id, {
      limit: 2,
      before: first[1]?.createdAt ?? null,
    });
    expect(next.map((entry) => entry.signature)).toEqual([signature('page-0')]);
    await expectDbError(listLedger(database.app, user.id, { limit: 0 }), 'invalid_input');
    await expectDbError(listLedger(database.app, user.id, { limit: 101 }), 'invalid_input');
  });

  it('gets one entry by signature, or null', async () => {
    const user = await newUser(database.app);
    await recordLedgerEntry(database.app, user.id, receiveEntry('one', '7'), T0);
    expect(
      (await getLedgerEntry(database.app, user.id, signature('one')))?.movements[0]?.amount,
    ).toBe('7');
    expect(await getLedgerEntry(database.app, user.id, signature('none'))).toBeNull();
  });
});
