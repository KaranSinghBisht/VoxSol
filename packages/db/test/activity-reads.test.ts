import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACTIVITY_LOOKUP_MAX,
  ledgerSignaturesAmong,
  sendRecipients,
} from '../src/ledger/activity-reads.ts';
import { recordLedgerEntry } from '../src/ledger/ledger.ts';
import type { NewLedgerEntry } from '../src/ledger/ledger-input.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  newContact,
  newUser,
  sendProposal,
  signature,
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

function receive(label: string): NewLedgerEntry {
  return {
    signature: signature(label),
    kind: 'receive',
    proposalId: null,
    status: 'finalized',
    finalizedSlot: '1',
    feeLamports: null,
    valuation: null,
    movements: [{ direction: 'in', mint: USDC_MINT, amount: '1', usdPrice: null, fiatValue: null }],
  };
}

describe('ledgerSignaturesAmong', () => {
  it("names only the user's own entries among the signatures asked about", async () => {
    const [alice, bob] = [await newUser(database.app), await newUser(database.app)];
    await recordLedgerEntry(database.app, alice.id, receive('a-1'));
    await recordLedgerEntry(database.app, bob.id, receive('b-1'));
    // One user's send is another's receive: the same signature in both ledgers.
    await recordLedgerEntry(database.app, bob.id, receive('a-2'));
    const asked = [signature('a-1'), signature('a-2'), signature('b-1'), signature('none')];
    expect(await ledgerSignaturesAmong(database.app, alice.id, asked)).toEqual([signature('a-1')]);
    const bobs = await ledgerSignaturesAmong(database.app, bob.id, asked);
    expect(bobs.sort()).toEqual([signature('a-2'), signature('b-1')].sort());
  });

  it('takes as many as one RPC call returns, and refuses one more', async () => {
    const user = await newUser(database.app);
    const many = Array.from({ length: ACTIVITY_LOOKUP_MAX + 1 }, (_, index) =>
      signature(`many-${String(index)}`),
    );
    const last = `many-${String(ACTIVITY_LOOKUP_MAX - 1)}`;
    await recordLedgerEntry(database.app, user.id, receive(last));
    expect(ACTIVITY_LOOKUP_MAX).toBe(1_000);
    expect(await ledgerSignaturesAmong(database.app, user.id, many.slice(0, -1))).toEqual([
      signature(last),
    ]);
    await expectDbError(ledgerSignaturesAmong(database.app, user.id, many), 'invalid_input');
  });

  it('asks nothing for no signatures, and refuses a malformed one', async () => {
    const user = await newUser(database.app);
    expect(await ledgerSignaturesAmong(database.app, user.id, [])).toEqual([]);
    await expectDbError(ledgerSignaturesAmong(database.app, user.id, ['0OIl']), 'invalid_input');
  });
});

describe('sendRecipients', () => {
  it("gives each of the user's sends its contact's address, and nothing for a swap", async () => {
    const [alice, bob] = [await newUser(database.app), await newUser(database.app)];
    const mom = await newContact(database.app, alice, 'Mom');
    const send = await createProposal(database.app, alice.id, sendProposal(mom));
    const swap = await createProposal(database.app, alice.id, swapProposal());
    const ids = [send.id, swap.id];
    expect(await sendRecipients(database.app, alice.id, ids)).toEqual([
      { proposalId: send.id, recipientAddress: mom.address },
    ]);
    expect(await sendRecipients(database.app, bob.id, ids)).toEqual([]);
    expect(await sendRecipients(database.app, alice.id, [])).toEqual([]);
    await expectDbError(sendRecipients(database.app, alice.id, ['not-a-uuid']), 'invalid_input');
  });
});
