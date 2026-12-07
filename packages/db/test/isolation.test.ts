import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyAuditChain, appendAudit } from '../src/audit/audit-log.ts';
import {
  findContactByName,
  getContact,
  listContacts,
  removeContact,
} from '../src/contacts/contacts.ts';
import {
  getLedgerEntry,
  listLedger,
  markLedgerFailed,
  markLedgerFinalized,
  recordLedgerEntry,
} from '../src/ledger/ledger.ts';
import {
  approveProposal,
  cancelProposal,
  markProposalFailed,
  markProposalSubmitted,
} from '../src/proposals/proposal-status.ts';
import {
  createProposal,
  expireOverdueProposals,
  getProposal,
  listPendingProposals,
} from '../src/proposals/proposals.ts';
import type { User } from '../src/users/user-row.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  minutesAfter,
  newContact,
  newUser,
  sendProposal,
  signature,
  T0,
  USDC_MINT,
} from './support/fixtures.ts';

let database: TestDatabase;
let alice: User;
let mallory: User;
let aliceContactId: string;
let aliceProposalId: string;
const ALICE_TX = signature('alice-tx');

beforeAll(async () => {
  database = await startTestDatabase();
  alice = await newUser(database.app);
  mallory = await newUser(database.app);
  const mom = await newContact(database.app, alice, 'Mom');
  aliceContactId = mom.id;
  aliceProposalId = (await createProposal(database.app, alice.id, sendProposal(mom), T0)).id;
  await recordLedgerEntry(
    database.app,
    alice.id,
    {
      signature: ALICE_TX,
      kind: 'send',
      proposalId: aliceProposalId,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: null,
      movements: [
        { direction: 'out', mint: USDC_MINT, amount: '1500000', usdPrice: null, fiatValue: null },
      ],
    },
    T0,
  );
  await appendAudit(
    database.app,
    alice.id,
    { kind: 'signature', proposalId: aliceProposalId, data: { signature: ALICE_TX } },
    T0,
  );
});

afterAll(async () => {
  await database.stop();
});

describe("one user can't read another's rows through this package", () => {
  it('contacts', async () => {
    expect(await listContacts(database.app, mallory.id)).toEqual([]);
    expect(await getContact(database.app, mallory.id, aliceContactId)).toBeNull();
    expect(await findContactByName(database.app, mallory.id, 'Mom')).toBeNull();
  });

  it('proposals', async () => {
    expect(await getProposal(database.app, mallory.id, aliceProposalId)).toBeNull();
    expect(await listPendingProposals(database.app, mallory.id, T0)).toEqual([]);
  });

  it('the ledger and the audit chain', async () => {
    expect(await getLedgerEntry(database.app, mallory.id, ALICE_TX)).toBeNull();
    expect(await listLedger(database.app, mallory.id, { limit: 100 })).toEqual([]);
    expect(await verifyAuditChain(database.app, mallory.id)).toEqual({
      ok: true,
      length: 0,
      head: null,
    });
  });
});

describe("one user can't change another's rows through this package", () => {
  it('contacts', async () => {
    await expectDbError(
      removeContact(database.app, mallory.id, aliceContactId, T0),
      'contact_not_found',
    );
    expect(await getContact(database.app, alice.id, aliceContactId)).not.toBeNull();
  });

  it('proposals', async () => {
    const later = minutesAfter(T0, 1);
    await expectDbError(
      approveProposal(database.app, mallory.id, aliceProposalId, later),
      'proposal_not_found',
    );
    await expectDbError(
      cancelProposal(database.app, mallory.id, aliceProposalId, later),
      'proposal_not_found',
    );
    await expectDbError(
      markProposalSubmitted(database.app, mallory.id, aliceProposalId, signature('m'), later),
      'proposal_not_found',
    );
    await expectDbError(
      markProposalFailed(database.app, mallory.id, aliceProposalId, 'x', later),
      'proposal_not_found',
    );
    expect(await expireOverdueProposals(database.app, mallory.id, minutesAfter(T0, 60))).toBe(0);
    expect((await getProposal(database.app, alice.id, aliceProposalId))?.status).toBe('pending');
  });

  it("proposals that name the other user's contact", async () => {
    const mom = await getContact(database.app, alice.id, aliceContactId);
    if (mom === null) throw new Error('fixture missing');
    await expectDbError(
      createProposal(database.app, mallory.id, sendProposal(mom), T0),
      'contact_not_found',
    );
  });

  it('the ledger', async () => {
    await expectDbError(
      markLedgerFinalized(database.app, mallory.id, ALICE_TX, '1', T0),
      'ledger_entry_not_found',
    );
    await expectDbError(
      markLedgerFailed(database.app, mallory.id, ALICE_TX, T0),
      'ledger_entry_not_found',
    );
    expect((await getLedgerEntry(database.app, alice.id, ALICE_TX))?.status).toBe('submitted');
  });

  it("the audit chain, which can't point at the other user's proposal", async () => {
    const entry = {
      kind: 'signature',
      proposalId: aliceProposalId,
      data: { signature: signature('m') },
    } as const;
    await expectDbError(appendAudit(database.app, mallory.id, entry, T0), 'proposal_not_found');
    expect(await verifyAuditChain(database.app, alice.id)).toMatchObject({ ok: true, length: 1 });
  });
});
