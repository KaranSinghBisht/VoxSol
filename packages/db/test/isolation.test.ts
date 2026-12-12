import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as db from '../src/index.ts';
import { ageProposal } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  changeFields,
  expectDbError,
  newContact,
  newUser,
  sendProposal,
  signature,
  swapProposal,
  USDC_MINT,
} from './support/fixtures.ts';
import { ASKED_SWAP, proposeGrant } from './support/grants.ts';
import type { DbErrorCode } from '../src/errors.ts';
import type { User } from '../src/users/user-row.ts';

/**
 * Every exported function that takes a user's ID, called with Mallory's ID
 * against Alice's rows: each must read nothing of Alice's, and, checked at
 * the end, change nothing of Alice's either.
 */

let database: TestDatabase;
let alice: User;
let mallory: User;
let eve: User;
const ids = {
  contact: '',
  pending: '',
  approved: '',
  claimed: '',
  invite: '',
  issuedSend: '',
  spendCall: '',
  grant: '',
  ask: '',
};
const ALICE_TX = signature('alice-tx');
const ALICE_STATEMENT = signature('alice-first-use');
const ALICE_KEY = {
  key: '0b6c4c1e-8a59-4a8e-9e43-7d1b2f0c9a11',
  route: 'test.write',
  requestHash: 'a'.repeat(64),
};
const ALICE_ISSUE = {
  messageHash: 'a1'.repeat(32),
  lastValidBlockHeight: '1000150',
  networkFee: '5000',
  accountDeposit: '0',
};
let before = '';

/** Every row of Alice's, in every table, as the owner sees it. */
async function aliceRows(): Promise<string> {
  const rows = await database.asOwner(
    (sql) => sql<{ snapshot: unknown }[]>`
      select jsonb_build_object(
        'user', (select to_jsonb(u) from voxsol.users u where u.id = ${alice.id}),
        'invite', (select to_jsonb(i) from voxsol.invites i where i.id = ${ids.invite}),
        'redemptions', (select jsonb_agg(r) from voxsol.invite_redemptions r where r.user_id = ${alice.id}),
        'contacts', (select jsonb_agg(c order by c.id) from voxsol.contacts c where c.user_id = ${alice.id}),
        'changes', (select jsonb_agg(h order by h.change_number) from voxsol.contact_changes h where h.user_id = ${alice.id}),
        'proposals', (select jsonb_agg(p order by p.id) from voxsol.proposals p where p.user_id = ${alice.id}),
        'issued', (select jsonb_agg(t order by t.id) from voxsol.issued_transactions t where t.user_id = ${alice.id}),
        'ledger', (select jsonb_agg(e order by e.id) from voxsol.ledger_entries e where e.user_id = ${alice.id}),
        'movements', (select jsonb_agg(m order by m.entry_id, m.ordinal) from voxsol.ledger_movements m where m.user_id = ${alice.id}),
        'audit', (select jsonb_agg(a order by a.seq) from voxsol.audit_log a where a.user_id = ${alice.id}),
        'keys', (select jsonb_agg(k) from voxsol.transcript_keys k where k.user_id = ${alice.id}),
        'statements', (select jsonb_agg(f) from voxsol.first_use_statements f where f.user_id = ${alice.id}),
        'idempotency', (select jsonb_agg(i) from voxsol.idempotency_keys i where i.user_id = ${alice.id}),
        'spend_calls', (select jsonb_agg(c order by c.id) from voxsol.spend_calls c where c.user_id = ${alice.id}),
        'spend_days', (select jsonb_agg(d order by d.day) from voxsol.spend_daily d where d.user_id = ${alice.id}),
        'agent_requests', (select jsonb_agg(r order by r.id) from voxsol.agent_requests r where r.user_id = ${alice.id}),
        'agent_pauses', (select jsonb_agg(p) from voxsol.agent_pauses p where p.user_id = ${alice.id})
      ) as snapshot
    `,
  );
  return JSON.stringify(rows[0]?.snapshot);
}

async function buildAlicesWorld(): Promise<void> {
  [alice, mallory, eve] = [
    await newUser(database.app),
    await newUser(database.app),
    await newUser(database.app),
  ];
  const mom = await newContact(database.app, alice, 'Mom');
  ids.contact = mom.id;
  const invite = await db.createInvite(database.app, {
    note: 'Alice',
    maxUses: 1,
    expiresAt: new Date('2999-01-01'),
  });
  ids.invite = invite.inviteId;
  await db.redeemInvite(database.app, alice.id, invite.code);
  await db.setUserPreferences(database.app, alice.id, { language: 'hi', currency: 'INR' });
  ids.pending = (await db.createProposal(database.app, alice.id, swapProposal())).id;
  const overdue = await db.createProposal(database.app, alice.id, swapProposal());
  await ageProposal(database, overdue.id, 11);
  ids.approved = (await db.createProposal(database.app, alice.id, swapProposal())).id;
  await db.approveProposal(database.app, alice.id, ids.approved);
  ids.issuedSend = (await db.createProposal(database.app, alice.id, sendProposal(mom))).id;
  await db.recordIssuedTransaction(database.app, alice.id, ids.issuedSend, ALICE_ISSUE);
  ids.claimed = (await db.createProposal(database.app, alice.id, sendProposal(mom))).id;
  await db.approveProposal(database.app, alice.id, ids.claimed);
  await db.markProposalSubmitted(database.app, alice.id, ids.claimed, ALICE_TX);
  await db.recordLedgerEntry(database.app, alice.id, aliceSend());
  await db.appendAudit(database.app, alice.id, {
    kind: 'signature',
    proposalId: ids.claimed,
    data: { signature: ALICE_TX },
  });
  await db.appendTranscript(database.app, alice.id, {
    proposalId: ids.claimed,
    text: 'Mom ko bhejo',
    language: 'hi',
    source: 'voice',
  });
  await db.recordFirstUse(database.app, alice.id, firstUseOf(alice, ALICE_STATEMENT));
  await db.saveIdempotentAnswer(database.app, alice.id, ALICE_KEY, { status: 201, body: { a: 1 } });
  const spend = await db.reserveSpend(database.app, alice.id, { kind: 'text_to_speech', units: 9 });
  if (spend.outcome !== 'reserved') throw new Error('fixture missing');
  ids.spendCall = spend.callId;
  ids.grant = (await proposeGrant(database.app, alice.id)).id;
  const ask = { ...ASKED_SWAP, grantId: ids.grant, clientName: 'Claude' };
  ids.ask = (await db.createAgentRequest(database.app, alice.id, ask)).id;
  // Paused behind its back: a pause of Alice's own would cancel the ask.
  await database.asOwner(
    (sql) => sql`
      insert into voxsol.agent_pauses (user_id, set_by) values (${alice.id}, 'user')
    `,
  );
}

function firstUseOf(user: User, statementSignature: string): db.FirstUseInput {
  return {
    wallet: user.walletAddress ?? '',
    termsVersion: '2026-12-02',
    privacyVersion: '2026-12-02',
    signedAt: new Date('2026-12-07T10:00:00.000Z'),
    signature: statementSignature,
  };
}

function aliceSend(): db.NewLedgerEntry {
  return {
    signature: ALICE_TX,
    kind: 'send',
    proposalId: ids.claimed,
    status: 'submitted',
    finalizedSlot: null,
    feeLamports: '5000',
    valuation: null,
    movements: [
      { direction: 'out', mint: USDC_MINT, amount: '1500000', usdPrice: null, fiatValue: null },
    ],
  };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await buildAlicesWorld();
  before = await aliceRows();
});

afterAll(async () => {
  await database.stop();
});

/** The call returns Mallory's own row. */
async function ownRow(call: Promise<{ readonly id: string }>): Promise<void> {
  expect((await call).id).toBe(mallory.id);
}

/** The call reads exactly `expected`: nothing of Alice's. */
async function sees(call: Promise<unknown>, expected: unknown): Promise<void> {
  expect(await call).toEqual(expected);
}

/** The call is refused with this code. */
async function refused(call: Promise<unknown>, code: DbErrorCode): Promise<void> {
  await expectDbError(call, code);
}

const FAR_FUTURE = new Date('2999-01-01T00:00:00.000Z');
const EMPTY_CHAIN = { ok: true, length: 0, head: null };

/** One case per exported function that takes a user's ID: Mallory's ID, Alice's rows. */
const CASES: Record<string, () => Promise<void>> = {
  getUser: () => ownRow(db.getUser(database.app, mallory.id).then((user) => user ?? { id: '' })),
  setUserWallet: () =>
    refused(
      db.setUserWallet(database.app, mallory.id, alice.walletAddress ?? ''),
      'wallet_mismatch',
    ),
  setUserPreferences: () =>
    ownRow(db.setUserPreferences(database.app, mallory.id, { language: 'en' })),
  confirmAdult: () => ownRow(db.confirmAdult(database.app, mallory.id)),
  acceptTerms: () => ownRow(db.acceptTerms(database.app, mallory.id, 'v9')),
  acceptPrivacyNotice: () => ownRow(db.acceptPrivacyNotice(database.app, mallory.id, 'v9')),
  eraseUser: async () => {
    await refused(db.eraseUser(database.app, mallory.id), 'permission_denied');
    await database.asOwner((sql) => db.eraseUser(sql, eve.id));
  },
  redeemInvite: async () => {
    const fresh = await db.createInvite(database.app, {
      note: 'M',
      maxUses: 1,
      expiresAt: FAR_FUTURE,
    });
    await expect(db.redeemInvite(database.app, mallory.id, fresh.code)).resolves.toBeDefined();
  },
  hasRedeemedInvite: () => sees(db.hasRedeemedInvite(database.app, eve.id), false),
  applyContactChange: async () => {
    // Mallory's own signature, removing Alice's contact: her book has no such contact.
    const own = changeFields(mallory, 1, 'remove', 'Mom', `${alice.id}:Mom`);
    await refused(
      db.applyContactChange(database.app, mallory.id, db.verifiedContactChange(own)),
      'contact_not_found',
    );
    // A change Alice signed but never sent, put into Mallory's book: not her wallet.
    const unsent = changeFields(alice, 1, 'add', 'Dad', 'unsent');
    await refused(
      db.applyContactChange(database.app, mallory.id, db.verifiedContactChange(unsent)),
      'wallet_mismatch',
    );
    // Alice's stored first change, replayed into Mallory's book: a signature stores once.
    const replayed = changeFields(alice, 1, 'add', 'Mom');
    await refused(
      db.applyContactChange(database.app, mallory.id, db.verifiedContactChange(replayed)),
      'contact_change_replayed',
    );
  },
  getAddressBook: () =>
    sees(db.getAddressBook(database.app, mallory.id), { contacts: [], latest: null }),
  listContactChanges: () =>
    sees(db.listContactChanges(database.app, mallory.id, { limit: 100 }), []),
  findContactByName: () => sees(db.findContactByName(database.app, mallory.id, 'Mom'), null),
  getContact: () => sees(db.getContact(database.app, mallory.id, ids.contact), null),
  createProposal: async () => {
    const mom = await db.getContact(database.app, alice.id, ids.contact);
    if (mom === null) throw new Error('fixture missing');
    await refused(
      db.createProposal(database.app, mallory.id, sendProposal(mom)),
      'contact_not_found',
    );
  },
  expireOverdueProposals: () => sees(db.expireOverdueProposals(database.app, mallory.id), 0),
  getProposal: () => sees(db.getProposal(database.app, mallory.id, ids.pending), null),
  listPendingProposals: () => sees(db.listPendingProposals(database.app, mallory.id), []),
  listOpenProposals: () => sees(db.listOpenProposals(database.app, mallory.id), []),
  approveProposal: () => notFound(db.approveProposal(database.app, mallory.id, ids.pending)),
  cancelProposal: () => notFound(db.cancelProposal(database.app, mallory.id, ids.pending)),
  markProposalSubmitted: () =>
    notFound(db.markProposalSubmitted(database.app, mallory.id, ids.approved, signature('m'))),
  markProposalFinalized: () =>
    notFound(db.markProposalFinalized(database.app, mallory.id, ids.claimed)),
  markProposalFailed: () =>
    notFound(db.markProposalFailed(database.app, mallory.id, ids.approved, 'x')),
  actionInFlight: () =>
    sees(
      database.app.begin((tx) => db.actionInFlight(tx, mallory.id)),
      false,
    ),
  lockProposal: () =>
    sees(
      database.app.begin((tx) => db.lockProposal(tx, mallory.id, ids.pending)),
      null,
    ),
  claimProposal: () =>
    notFound(
      database.app.begin((tx) =>
        db.claimProposal(tx, mallory.id, ids.issuedSend, signature('m-claim'), {
          messageHash: ALICE_ISSUE.messageHash,
          lastValidBlockHeight: ALICE_ISSUE.lastValidBlockHeight,
        }),
      ),
    ),
  recordIssuedTransaction: () =>
    notFound(
      db.recordIssuedTransaction(database.app, mallory.id, ids.issuedSend, {
        ...ALICE_ISSUE,
        messageHash: 'b2'.repeat(32),
      }),
    ),
  getSwapSearch: () => sees(db.getSwapSearch(database.app, mallory.id, ids.pending), null),
  saveSwapSearch: () =>
    notFound(
      db.saveSwapSearch(database.app, mallory.id, ids.pending, {
        upperSlot: '1',
        examined: 0,
        before: null,
      }),
    ),
  listIssuedTransactions: () =>
    sees(db.listIssuedTransactions(database.app, mallory.id, ids.issuedSend), []),
  recordLedgerEntry: () => notFound(db.recordLedgerEntry(database.app, mallory.id, aliceSend())),
  getLedgerEntry: () => sees(db.getLedgerEntry(database.app, mallory.id, ALICE_TX), null),
  listLedger: () => sees(db.listLedger(database.app, mallory.id, { limit: 100 }), []),
  ledgerSignaturesAmong: () =>
    sees(db.ledgerSignaturesAmong(database.app, mallory.id, [ALICE_TX]), []),
  sendRecipients: () => sees(db.sendRecipients(database.app, mallory.id, [ids.claimed]), []),
  markLedgerFinalized: () =>
    refused(
      db.markLedgerFinalized(database.app, mallory.id, ALICE_TX, '1'),
      'ledger_entry_not_found',
    ),
  markLedgerFailed: () =>
    refused(
      db.markLedgerFailed(database.app, mallory.id, ALICE_TX, null),
      'ledger_entry_not_found',
    ),
  appendAudit: () =>
    notFound(
      db.appendAudit(database.app, mallory.id, {
        kind: 'signature',
        proposalId: ids.claimed,
        data: { signature: ALICE_TX },
      }),
    ),
  appendTranscript: () =>
    notFound(
      db.appendTranscript(database.app, mallory.id, {
        proposalId: ids.claimed,
        text: 'x',
        language: 'en',
        source: 'chat',
      }),
    ),
  verifyAuditChain: () => sees(db.verifyAuditChain(database.app, mallory.id), EMPTY_CHAIN),
  simulationQuoteHeights: () =>
    sees(db.simulationQuoteHeights(database.app, mallory.id, ids.claimed), new Map()),
  recordFirstUse: async () => {
    // Alice's wallet for Mallory: refused. Alice's signed statement replayed: stored once only.
    await refused(
      db.recordFirstUse(database.app, mallory.id, firstUseOf(alice, signature('m-first-use'))),
      'wallet_mismatch',
    );
    await refused(
      db.recordFirstUse(database.app, mallory.id, firstUseOf(mallory, ALICE_STATEMENT)),
      'first_use_replayed',
    );
  },
  checkIdempotencyKey: () =>
    sees(db.checkIdempotencyKey(database.app, mallory.id, ALICE_KEY), { kind: 'none' }),
  saveIdempotentAnswer: () =>
    expect(
      db.saveIdempotentAnswer(database.app, mallory.id, ALICE_KEY, { status: 200, body: {} }),
    ).resolves.toBeUndefined(),
  // Before reserveSpend below: Mallory has spent nothing today, whatever Alice has.
  readSpendStanding: async () => {
    expect((await db.readSpendStanding(database.app, mallory.id)).daySpent).toBe(0);
  },
  reserveSpend: async () => {
    const own = await db.reserveSpend(database.app, mallory.id, {
      kind: 'text_to_speech',
      units: 1,
    });
    expect(own.outcome).toBe('reserved');
  },
  settleSpend: () =>
    refused(db.settleSpend(database.app, mallory.id, ids.spendCall, 0), 'invalid_input'),
  createAgentRequest: () =>
    refused(
      db.createAgentRequest(database.app, mallory.id, {
        ...ASKED_SWAP,
        grantId: ids.grant,
        clientName: 'Claude',
      }),
      'not_found',
    ),
  declineAgentRequest: () =>
    sees(db.declineAgentRequest(database.app, mallory.id, ids.ask), 'gone'),
  claimAllowanceSignature: () =>
    sees(
      db.claimAllowanceSignature(
        database.app,
        mallory.id,
        ids.ask,
        signature('mallory-claim'),
        '1',
      ),
      'gone',
    ),
  releaseAllowanceClaim: () =>
    sees(
      db.releaseAllowanceClaim(database.app, mallory.id, signature('mallory-release'), 'failed'),
      'gone',
    ),
  readWaitingAsk: () => sees(db.readWaitingAsk(database.app, mallory.id, ids.ask), null),
  listUnpaidAllowanceClaims: () => sees(db.listUnpaidAllowanceClaims(database.app, mallory.id), []),
  markAllowancePaid: () =>
    sees(db.markAllowancePaid(database.app, mallory.id, signature('mallory-paid')), 'gone'),
  readClaimedAsk: () =>
    sees(db.readClaimedAsk(database.app, mallory.id, signature('alice-ask')), null),
  cancelAgentRequest: () =>
    sees(db.cancelAgentRequest(database.app, mallory.id, ids.grant, ids.ask), 'not_waiting'),
  beginAgentLink: () =>
    sees(
      database.app.begin((tx) => db.beginAgentLink(tx, mallory.id, ids.ask, ASKED_SWAP)),
      'gone',
    ),
  linkAgentRequest: () =>
    sees(
      database.app.begin((tx) => db.linkAgentRequest(tx, mallory.id, ids.ask, ids.pending)),
      'gone',
    ),
  pauseAgentRequests: () =>
    expect(db.pauseAgentRequests(database.app, mallory.id, 'user')).resolves.toBeUndefined(),
  resumeAgentRequests: () => sees(db.resumeAgentRequests(database.app, mallory.id), true),
  readAgentPause: () => sees(db.readAgentPause(database.app, mallory.id), null),
  listInboxRequests: () => sees(db.listInboxRequests(database.app, mallory.id), []),
  listGrantAgentRequests: () =>
    sees(db.listGrantAgentRequests(database.app, mallory.id, ids.grant), []),
  userCanPropose: () => sees(db.userCanPropose(database.app, mallory.id), false),
  readAgentInbox: () =>
    sees(db.readAgentInbox(database.app, mallory.id), {
      pausedBy: null,
      canPropose: false,
      requests: [],
    }),
  listSendSwapActivity: () => sees(db.listSendSwapActivity(database.app, mallory.id), []),
  requestAccountDeletion: async () => {
    const due = await db.requestAccountDeletion(database.app, mallory.id);
    expect(due === null || due instanceof Date).toBe(true);
  },
  keepAccount: async () => {
    expect(typeof (await db.keepAccount(database.app, mallory.id))).toBe('boolean');
  },
  readDeletionDue: async () => {
    const due = await db.readDeletionDue(database.app, mallory.id);
    expect(due === null || due instanceof Date).toBe(true);
  },
};

async function notFound(call: Promise<unknown>): Promise<void> {
  await refused(call, 'proposal_not_found');
}

/** The exported functions whose second parameter is a user's ID, read from their source. */
function userScopedExports(): string[] {
  return Object.entries(db as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'function')
    .map(([name, value]) => [name, Function.prototype.toString.call(value)] as const)
    .filter(([, source]) => !source.startsWith('class'))
    .filter(([, source]) => /\(([^)]*)\)/.exec(source)?.[1]?.split(',')[1]?.trim() === 'userId')
    .map(([name]) => name)
    .sort();
}

describe("one user can't read or change another's rows through this package", () => {
  it('covers every exported function that takes a user ID', () => {
    expect(Object.keys(CASES).sort()).toEqual(userScopedExports());
  });

  it.each(Object.keys(CASES))('%s', async (name) => {
    await CASES[name]?.();
  });

  it("left every row of Alice's exactly as it was", async () => {
    expect(await aliceRows()).toBe(before);
  });
});
