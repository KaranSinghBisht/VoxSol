import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedContactChange } from '../src/contacts/contact-change.ts';
import { applyContactChange } from '../src/contacts/contacts.ts';
import { toDbError } from '../src/errors.ts';
import {
  approveProposal,
  cancelProposal,
  markProposalFailed,
  markProposalFinalized,
  markProposalSubmitted,
} from '../src/proposals/proposal-status.ts';
import {
  createProposal,
  expireOverdueProposals,
  getProposal,
  listOpenProposals,
  listPendingProposals,
} from '../src/proposals/proposals.ts';
import { ageProposal, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  address,
  changeFields,
  expectDbError,
  newContact,
  newUser,
  nextChange,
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

/** The DbError code a raw statement fails with, or 'succeeded'. */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('createProposal', () => {
  it('stores a swap as shown and said, pending for 10 minutes by the database clock', async () => {
    const user = await newUser(database.app);
    const before = await dbNow(database);
    const proposal = await createProposal(database.app, user.id, swapProposal());
    expect(proposal).toMatchObject({
      source: 'voice',
      intent: swapProposal().intent,
      language: 'hi',
      previewText: swapProposal().previewText,
      previewSpeech: swapProposal().previewSpeech,
      bounds: swapProposal().bounds,
      unsignedTransaction: 'AQID',
      rebuild: null,
      status: 'pending',
      transactionSignature: null,
      failureCode: null,
    });
    expectBetween(proposal.createdAt, before, await dbNow(database));
    expect(proposal.expiresAt.getTime() - proposal.createdAt.getTime()).toBe(10 * 60 * 1000);
  });

  it("copies a send's recipient from the user's own contact, never from the caller", async () => {
    const user = await newUser(database.app);
    const mom = await newContact(database.app, user, 'Mom');
    const proposal = await createProposal(database.app, user.id, sendProposal(mom));
    expect(proposal.bounds).toEqual({
      kind: 'send',
      inputMint: USDC_MINT,
      inputAmount: '1500000',
      contactId: mom.id,
      recipientAddress: mom.address,
      maxFeeLamports: '10000',
    });
    expect(proposal.rebuild).toEqual({ quote: 'none', slippageBps: 50 });
  });

  it("refuses, in the database, a recipient that isn't the named contact's address", async () => {
    const user = await newUser(database.app);
    const mom = await newContact(database.app, user, 'Mom');
    const insert = (): Promise<unknown> => database.app`
      insert into voxsol.proposals (user_id, source, kind, intent, language, preview_text,
        input_mint, input_amount, contact_id, recipient_address, max_fee_lamports, rebuild)
      values (${user.id}, 'app', 'send', '{}', 'en', 'x', ${USDC_MINT}, 1, ${mom.id},
        ${address('attacker')}, 0, '{}')
    `;
    expect(await outcome(insert)).toBe('contact_not_found');
  });

  it("refuses a send to a removed contact or to another user's contact", async () => {
    const [user, stranger] = [await newUser(database.app), await newUser(database.app)];
    const gone = await newContact(database.app, user, 'Gone');
    const removal = changeFields(user, await nextChange(database.app, user), 'remove', 'Gone');
    await applyContactChange(database.app, user.id, verifiedContactChange(removal));
    await expectDbError(
      createProposal(database.app, user.id, sendProposal(gone)),
      'contact_not_found',
    );
    const theirs = await newContact(database.app, stranger, 'Theirs');
    const steal = createProposal(database.app, user.id, sendProposal(theirs));
    await expectDbError(steal, 'contact_not_found');
  });

  it('refuses floats, bad amounts, mismatched kinds, and nothing to sign or rebuild', async () => {
    const user = await newUser(database.app);
    const base = swapProposal();
    const withBounds = (bounds: Record<string, unknown>) => ({
      ...base,
      bounds: { ...base.bounds, ...bounds },
    });
    const send = {
      type: 'send',
      contact: 'Mom',
      token: 'USDC',
      amount: { value: '1', unit: 'token' },
    };
    const bad: unknown[] = [
      withBounds({ inputAmount: 0.5 }),
      withBounds({ inputAmount: '0.5' }),
      withBounds({ inputAmount: '-5' }),
      withBounds({ inputAmount: '0' }),
      withBounds({ minOutputAmount: '18446744073709551616' }),
      withBounds({ outputMint: base.bounds.inputMint }),
      { ...base, intent: send },
      { ...base, unsignedTransaction: null, rebuild: null },
      { ...base, unsignedTransaction: 'not base64!' },
      { ...base, previewText: '' },
    ];
    for (const proposal of bad) {
      await expectDbError(
        createProposal(database.app, user.id, proposal as never),
        'invalid_input',
      );
    }
  });

  it('lets the app set no status, signature or time on a new proposal', async () => {
    const user = await newUser(database.app);
    const insert = (): Promise<unknown> => database.app`
      insert into voxsol.proposals (user_id, source, kind, intent, language, preview_text,
        input_mint, input_amount, output_mint, min_output_amount, max_fee_lamports, rebuild,
        created_at, expires_at)
      values (${user.id}, 'app', 'swap', '{}', 'en', 'x', ${USDC_MINT}, 1, ${address('o')}, 1, 0,
        '{}', '2999-01-01', '2999-01-01 00:10')
    `;
    expect(await outcome(insert)).toBe('permission_denied');
  });
});

describe('limits, by the database clock', () => {
  it('allows 3 pending proposals per user, then refuses a 4th until one is settled', async () => {
    const user = await newUser(database.app);
    const made = [];
    for (let i = 0; i < 3; i += 1)
      made.push(await createProposal(database.app, user.id, swapProposal()));
    await expectDbError(
      createProposal(database.app, user.id, swapProposal()),
      'proposal_limit_pending',
    );
    await cancel(user.id, made[0]?.id ?? '');
    await expect(createProposal(database.app, user.id, swapProposal())).resolves.toBeDefined();
  });

  it('expires overdue proposals first, so they stop counting as pending', async () => {
    const user = await newUser(database.app);
    for (let i = 0; i < 3; i += 1) {
      const proposal = await createProposal(database.app, user.id, swapProposal());
      await ageProposal(database, proposal.id, 11);
    }
    expect((await createProposal(database.app, user.id, swapProposal())).status).toBe('pending');
    const statuses = await database.asOwner(
      (sql) => sql<{ status: string; n: string }[]>`
        select status, count(*) as n from voxsol.proposals
        where user_id = ${user.id} group by status order by status
      `,
    );
    expect(statuses.map((row) => [row.status, row.n])).toEqual([
      ['expired', '3'],
      ['pending', '1'],
    ]);
  });

  it('allows 10 proposals in any hour, then refuses the 11th until the hour has passed', async () => {
    const user = await newUser(database.app);
    const made = [];
    for (let i = 0; i < 10; i += 1) {
      const proposal = await createProposal(database.app, user.id, swapProposal());
      await cancel(user.id, proposal.id);
      made.push(proposal.id);
    }
    await expectDbError(
      createProposal(database.app, user.id, swapProposal()),
      'proposal_limit_hourly',
    );
    for (const id of made) await ageProposal(database, id, 61);
    await expect(createProposal(database.app, user.id, swapProposal())).resolves.toBeDefined();
  });

  it('counts limits per user', async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    for (let i = 0; i < 3; i += 1) await createProposal(database.app, a.id, swapProposal());
    await expect(createProposal(database.app, b.id, swapProposal())).resolves.toBeDefined();
  });
});

describe('the approvals inbox', () => {
  it('lists pending proposals that have not expired, newest first, and expires the rest', async () => {
    const user = await newUser(database.app);
    const old = await createProposal(database.app, user.id, swapProposal());
    const recent = await createProposal(database.app, user.id, swapProposal());
    await ageProposal(database, old.id, 5);
    const ids = async () => (await listPendingProposals(database.app, user.id)).map((p) => p.id);
    expect(await ids()).toEqual([recent.id, old.id]);
    await ageProposal(database, old.id, 6);
    expect(await ids()).toEqual([recent.id]);
    expect(await expireOverdueProposals(database.app, user.id)).toBe(1);
    expect((await getProposal(database.app, user.id, old.id))?.status).toBe('expired');
    const outcomes = await database.app<{ data: unknown }[]>`
      select data from voxsol.audit_log where user_id = ${user.id} and kind = 'outcome'
    `;
    expect(outcomes.map((row) => row.data)).toEqual([
      { status: 'expired', slot: null, code: null },
    ]);
  });
});

describe('the open proposals', () => {
  it('lists pending inside its time, approved and submitted, newest first, and nothing settled', async () => {
    const user = await newUser(database.app);
    const make = async () => (await createProposal(database.app, user.id, swapProposal())).id;
    const overdue = await make();
    await ageProposal(database, overdue, 11);
    const finalized = await make();
    await approveProposal(database.app, user.id, finalized);
    await markProposalSubmitted(database.app, user.id, finalized, signature('final'));
    await markProposalFinalized(database.app, user.id, finalized);
    const cancelled = await make();
    await cancelProposal(database.app, user.id, cancelled);
    const failed = await make();
    await approveProposal(database.app, user.id, failed);
    await markProposalFailed(database.app, user.id, failed, 'x');
    const submitted = await make();
    await approveProposal(database.app, user.id, submitted);
    await markProposalSubmitted(database.app, user.id, submitted, signature('open'));
    const approved = await make();
    await approveProposal(database.app, user.id, approved);
    const waiting = await make();
    const open = await listOpenProposals(database.app, user.id);
    expect(open.map((p) => [p.id, p.status])).toEqual([
      [waiting, 'pending'],
      [approved, 'approved'],
      [submitted, 'submitted'],
    ]);
  });
});

async function cancel(userId: string, proposalId: string): Promise<void> {
  await cancelProposal(database.app, userId, proposalId);
}
