import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NewLedgerEntry } from '../src/ledger/ledger-input.ts';
import {
  getLedgerEntry,
  listLedger,
  markLedgerFailed,
  markLedgerFinalized,
  recordLedgerEntry,
} from '../src/ledger/ledger.ts';
import { guard } from '../src/errors.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { ageLedger, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  newContact,
  newUser,
  sendProposal,
  signature,
  SOL_MINT,
  swapProposal,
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
    const proposal = await createProposal(database.app, user.id, swapProposal());
    const before = await dbNow(database);
    const recorded = await recordLedgerEntry(
      database.app,
      user.id,
      swapEntry('swap-1', proposal.id),
    );
    expect(recorded.created).toBe(true);
    expect(recorded.entry).toMatchObject({
      signature: signature('swap-1'),
      kind: 'swap',
      proposalId: proposal.id,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: { currency: 'INR', usdRate: '84.125' },
      movements: swapEntry('swap-1', null).movements,
    });
    expectBetween(recorded.entry.createdAt, before, await dbNow(database));
  });

  it('keeps every digit of a u64 amount', async () => {
    const user = await newUser(database.app);
    const max = receiveEntry('max', '18446744073709551615');
    const { entry } = await recordLedgerEntry(database.app, user.id, max);
    expect(entry.movements[0]?.amount).toBe('18446744073709551615');
    expect(entry.finalizedSlot).toBe('312345678');
  });

  it('records a retried signature once, and says so', async () => {
    const user = await newUser(database.app);
    const first = await recordLedgerEntry(database.app, user.id, receiveEntry('retry', '1000'));
    const again = await recordLedgerEntry(database.app, user.id, receiveEntry('retry', '999'));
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
    expect((await recordLedgerEntry(database.app, sender.id, send)).created).toBe(true);
    const received = receiveEntry('between-us', '1500000');
    expect((await recordLedgerEntry(database.app, receiver.id, received)).created).toBe(true);
  });

  it("refuses another user's proposal, one of another kind, and a proposal recorded twice", async () => {
    const [user, other] = [await newUser(database.app), await newUser(database.app)];
    const theirs = await createProposal(database.app, other.id, swapProposal());
    const stolen = recordLedgerEntry(database.app, user.id, swapEntry('stolen', theirs.id));
    await expectDbError(stolen, 'proposal_not_found');
    const mom = await newContact(database.app, user, 'Mom');
    const send = await createProposal(database.app, user.id, sendProposal(mom));
    const wrongKind = recordLedgerEntry(database.app, user.id, swapEntry('wrong-kind', send.id));
    await expectDbError(wrongKind, 'proposal_not_found');
    const swap = await createProposal(database.app, user.id, swapProposal());
    await recordLedgerEntry(database.app, user.id, swapEntry('once', swap.id));
    const twice = recordLedgerEntry(database.app, user.id, swapEntry('twice', swap.id));
    await expectDbError(twice, 'conflict');
  });

  it('refuses malformed entries', async () => {
    const user = await newUser(database.app);
    const good = swapEntry('bad', null);
    const [out, into] = good.movements;
    const bad: unknown[] = [
      { ...good, movements: [] },
      { ...good, status: 'finalized' },
      { ...good, finalizedSlot: '312345678' },
      { ...good, kind: 'receive' },
      { ...good, valuation: null },
      { ...good, movements: [{ ...out, amount: 1.5 }, into] },
      { ...good, movements: [{ ...out, usdPrice: '1e3' }, into] },
      { ...good, valuation: { currency: 'INR', usdRate: '0' } },
      { ...good, signature: 'not-a-signature' },
    ];
    for (const entry of bad) {
      await expectDbError(
        recordLedgerEntry(database.app, user.id, entry as never),
        'invalid_input',
      );
    }
  });
});

describe('ledger status', () => {
  it('moves submitted to finalized with its slot, or to failed, and nowhere else', async () => {
    const user = await newUser(database.app);
    await recordLedgerEntry(database.app, user.id, swapEntry('to-final', null));
    const done = await markLedgerFinalized(
      database.app,
      user.id,
      signature('to-final'),
      '312345999',
    );
    expect([done.status, done.finalizedSlot]).toEqual(['finalized', '312345999']);
    const late = markLedgerFailed(database.app, user.id, signature('to-final'), null);
    await expectDbError(late, 'invalid_transition');
    const again = markLedgerFinalized(database.app, user.id, signature('to-final'), '1');
    await expectDbError(again, 'invalid_transition');

    await recordLedgerEntry(database.app, user.id, swapEntry('to-fail', null));
    expect((await markLedgerFailed(database.app, user.id, signature('to-fail'), null)).status).toBe(
      'failed',
    );
    const missing = markLedgerFailed(database.app, user.id, signature('nothing'), null);
    await expectDbError(missing, 'ledger_entry_not_found');
  });
});

/** A raw statement's failure as this package's DbError. */
function guardOf(query: PromiseLike<unknown>): Promise<void> {
  return guard(async () => {
    await query;
  });
}

describe('a failed entry', () => {
  it('keeps the fee and the slot of a transaction that landed, and no fee for one that never did', async () => {
    const user = await newUser(database.app);
    await recordLedgerEntry(database.app, user.id, swapEntry('landed', null));
    const landed = await markLedgerFailed(database.app, user.id, signature('landed'), '777');
    expect([landed.status, landed.finalizedSlot, landed.feeLamports]).toEqual([
      'failed',
      '777',
      swapEntry('landed', null).feeLamports,
    ]);
    await recordLedgerEntry(database.app, user.id, swapEntry('lost', null));
    const lost = await markLedgerFailed(database.app, user.id, signature('lost'), null);
    expect([lost.status, lost.finalizedSlot, lost.feeLamports]).toEqual(['failed', null, '0']);
  });

  it('may be written as failed at once, as a swap is: with its slot and fee if it landed', async () => {
    const user = await newUser(database.app);
    const failed = { ...swapEntry('failed-at-once', null), status: 'failed' as const };
    const landed = await recordLedgerEntry(database.app, user.id, {
      ...failed,
      finalizedSlot: '777',
    });
    expect([landed.entry.status, landed.entry.finalizedSlot, landed.entry.feeLamports]).toEqual([
      'failed',
      '777',
      '5000',
    ]);
    const lost = await recordLedgerEntry(database.app, user.id, {
      ...failed,
      signature: signature('never-landed'),
      feeLamports: '0',
    });
    expect([lost.entry.status, lost.entry.finalizedSlot, lost.entry.feeLamports]).toEqual([
      'failed',
      null,
      '0',
    ]);
  });

  it('lets the app change the fee only to 0, on the move to failed', async () => {
    const user = await newUser(database.app);
    await recordLedgerEntry(database.app, user.id, swapEntry('fee', null));
    const raise = database.app`
      update voxsol.ledger_entries set status = 'failed', fee_lamports = 99999
      where user_id = ${user.id} and signature = ${signature('fee')}
    `;
    await expectDbError(guardOf(raise), 'immutable');
    const final = database.app`
      update voxsol.ledger_entries set status = 'finalized', finalized_slot = 1, fee_lamports = 0
      where user_id = ${user.id} and signature = ${signature('fee')}
    `;
    await expectDbError(guardOf(final), 'immutable');
  });
});

describe('reading the ledger', () => {
  it('pages newest first on (time, id), skipping nothing when entries share a time', async () => {
    const user = await newUser(database.app);
    // One transaction: every entry gets the same time from the database's clock.
    await database.app.begin(async (tx) => {
      for (let i = 0; i < 5; i += 1) {
        await recordLedgerEntry(tx, user.id, receiveEntry(`tie-${String(i)}`, '1'));
      }
    });
    await recordLedgerEntry(database.app, user.id, receiveEntry('older', '1'));
    await ageLedger(database, signature('older'), 60);
    const seen: string[] = [];
    let page = await listLedger(database.app, user.id, { limit: 2 });
    while (page.length > 0) {
      seen.push(...page.map((entry) => entry.signature));
      const last = page[page.length - 1];
      if (last === undefined) break;
      page = await listLedger(database.app, user.id, {
        limit: 2,
        before: { createdAt: last.createdAt, id: last.id },
      });
    }
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
    expect(seen[5]).toBe(signature('older'));
    await expectDbError(listLedger(database.app, user.id, { limit: 0 }), 'invalid_input');
    await expectDbError(listLedger(database.app, user.id, { limit: 101 }), 'invalid_input');
  });

  it('gets one entry by signature, or null', async () => {
    const user = await newUser(database.app);
    await recordLedgerEntry(database.app, user.id, receiveEntry('one', '7'));
    const one = await getLedgerEntry(database.app, user.id, signature('one'));
    expect(one?.movements[0]?.amount).toBe('7');
    expect(await getLedgerEntry(database.app, user.id, signature('none'))).toBeNull();
  });
});
